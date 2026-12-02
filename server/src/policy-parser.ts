import { TRACKED_RESOURCE_TYPES } from "./constants.js";
import type { PolicyCoverageCard, PolicyFileRecord, PolicyRuleItem, SeverityLevel } from "./types.js";

const PACKAGE_PATTERN = /^package\s+([A-Za-z0-9_.]+)/m;
const HASH_RULE_COMMENT_PATTERN = /^#\s*([A-Za-z0-9_-]+)\s*·\s*(High|Medium|Low)\s*·\s*(.+)$/;
const POLICY_COMMENT_PATTERN = /^#\s*Policy\s+([A-Za-z0-9_-]+)\s*:\s*(.+)$/i;
const RULE_HEAD_PATTERN = /^(violations|deny)\s+contains\b/;
const POLICY_ID_FIELD_PATTERN = /"policy_id"\s*:\s*"([^"]+)"/;
const SEVERITY_FIELD_PATTERN = /"severity"\s*:\s*"(High|Medium|Low)"/;
const MAKE_FINDING_PATTERN = /make_finding\(\s*"([^"]+)"\s*,\s*"(High|Medium|Low)"/;

const DEFAULT_FALLBACK_SEVERITY: SeverityLevel = "Medium";

interface ParsedComment {
    id: string;
    severity?: SeverityLevel;
    title: string;
    line: number;
}

function parseRuleComment(lineText: string, lineNumber: number): ParsedComment | null {
    const trimmed = lineText.trim();
    const hashMatch = HASH_RULE_COMMENT_PATTERN.exec(trimmed);

    if (hashMatch) {
        return {
            id: hashMatch[1],
            severity: hashMatch[2] as SeverityLevel,
            title: hashMatch[3].trim(),
            line: lineNumber,
        };
    }

    const policyMatch = POLICY_COMMENT_PATTERN.exec(trimmed);

    if (policyMatch) {
        const cleanedTitle = policyMatch[2].trim().replace(/\.$/, "");

        return {
            id: policyMatch[1],
            title: cleanedTitle,
            line: lineNumber,
        };
    }

    return null;
}

function findBlockDetails(
    lines: string[],
    startIndex: number,
): { policyId?: string; severity?: SeverityLevel; endIndex: number } {
    let braceDepth = 0;
    let hasStartedBlock = false;
    let policyId: string | undefined;
    let severity: SeverityLevel | undefined;

    for (let index = startIndex; index < lines.length; index += 1) {
        const lineText = lines[index];
        const idMatch = POLICY_ID_FIELD_PATTERN.exec(lineText);

        if (idMatch && !policyId) {
            policyId = idMatch[1];
        }

        const sevMatch = SEVERITY_FIELD_PATTERN.exec(lineText);

        if (sevMatch && !severity) {
            severity = sevMatch[1] as SeverityLevel;
        }

        const findingMatch = MAKE_FINDING_PATTERN.exec(lineText);

        if (findingMatch) {
            if (!policyId) {
                policyId = findingMatch[1];
            }

            if (!severity) {
                severity = findingMatch[2] as SeverityLevel;
            }
        }

        for (const character of lineText) {
            if (character === "{") {
                braceDepth += 1;
                hasStartedBlock = true;
            } else if (character === "}") {
                braceDepth -= 1;
            }
        }

        const blockClosed = hasStartedBlock && braceDepth <= 0;

        if (blockClosed) {
            return { policyId, severity, endIndex: index };
        }
    }

    return { policyId, severity, endIndex: lines.length - 1 };
}

export function extractPackageName(code: string): string {
    const match = PACKAGE_PATTERN.exec(code);

    if (match) {
        return match[1];
    }

    return "azure.audit";
}

export function extractRules(code: string): PolicyRuleItem[] {
    const lines = code.split(/\r?\n/);
    const rules: PolicyRuleItem[] = [];
    let pendingComment: ParsedComment | null = null;
    let fallbackIndex = 1;

    for (let index = 0; index < lines.length; index += 1) {
        const lineNumber = index + 1;
        const lineText = lines[index];
        const parsedComment = parseRuleComment(lineText, lineNumber);

        if (parsedComment) {
            pendingComment = parsedComment;
            continue;
        }

        const trimmed = lineText.trim();
        const isRuleHead = RULE_HEAD_PATTERN.test(trimmed);

        if (!isRuleHead) {
            const isBlank = trimmed.length === 0;
            const isComment = trimmed.startsWith("#");

            if (!isBlank && !isComment && !trimmed.startsWith("allowed_") && !trimmed.startsWith("tls_") && !trimmed.startsWith("network_") && !trimmed.startsWith("max_") && !trimmed.startsWith("stale_")) {
                pendingComment = null;
            }

            continue;
        }

        const blockDetails = findBlockDetails(lines, index);
        const ruleId = blockDetails.policyId ?? pendingComment?.id ?? String(fallbackIndex).padStart(2, "0");
        const ruleSeverity = blockDetails.severity ?? pendingComment?.severity ?? DEFAULT_FALLBACK_SEVERITY;
        const ruleTitle = pendingComment?.title ?? `Policy rule ${ruleId}`;
        const ruleLine = pendingComment?.line ?? lineNumber;

        rules.push({
            id: ruleId,
            severity: ruleSeverity,
            title: ruleTitle,
            line: ruleLine,
        });

        pendingComment = null;
        fallbackIndex += 1;
        index = blockDetails.endIndex;
    }

    return rules;
}

export function extractResourceTypes(code: string, fileName: string): string[] {
    const detected: string[] = [];
    const lowerCode = code.toLowerCase();

    if (lowerCode.includes("microsoft.storage/storageaccounts")) {
        detected.push("Storage Account");
    }

    if (lowerCode.includes("microsoft.web/sites") && lowerCode.includes("functionapp")) {
        detected.push("Function App");
    } else if (lowerCode.includes("microsoft.web/sites")) {
        detected.push("App Service");
    }

    if (lowerCode.includes("microsoft.logic/workflows")) {
        detected.push("Logic App");
    }

    const hasDetectedTypes = detected.length > 0;

    if (hasDetectedTypes) {
        return detected;
    }

    const isSharedPolicy = fileName === "common.rego" || fileName === "tagging.rego";

    if (isSharedPolicy) {
        return ["Storage Account", "Function App", "Logic App"];
    }

    return ["Storage Account"];
}

export function buildCoverageCards(files: PolicyFileRecord[]): PolicyCoverageCard[] {
    const cards: PolicyCoverageCard[] = [];

    for (const resourceType of TRACKED_RESOURCE_TYPES) {
        const matchingFiles = files.filter((file) => file.appliesTo.includes(resourceType));
        let ruleCount = 0;
        let highCount = 0;
        let mediumCount = 0;
        let lowCount = 0;

        for (const file of matchingFiles) {
            for (const rule of file.rules) {
                ruleCount += 1;

                if (rule.severity === "High") {
                    highCount += 1;
                } else if (rule.severity === "Medium") {
                    mediumCount += 1;
                } else {
                    lowCount += 1;
                }
            }
        }

        const hasPolicies = ruleCount > 0;
        let subtitle = "No policies yet";

        if (hasPolicies) {
            const fileNoun = matchingFiles.length === 1 ? "file" : "files";

            subtitle = `${highCount} high, ${mediumCount} medium, ${lowCount} low · ${matchingFiles.length} ${fileNoun}`;
        }

        cards.push({
            resourceType,
            ruleCount,
            subtitle,
            hasPolicies,
        });
    }

    return cards;
}

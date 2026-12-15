import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { OpaRepository } from "../repository/opa.js";
import { PolicyRepository } from "../repository/policy.js";
import { ResourceTypeRepository } from "../repository/resource-type.js";
import {
    DEFAULT_UPDATED_BY,
    HTTP_BAD_REQUEST,
    HTTP_CONFLICT,
    HTTP_NOT_FOUND,
    POLICY_BUCKET,
    REGO_EXTENSION,
} from "../utils/constants.js";
import type {
    PolicyCoverageCard,
    PolicyFileEntry,
    PolicyFileRecord,
    PolicyMetadataEntry,
    PolicyRuleItem,
    PolicySaveOutcome,
    PolicySyncFailure,
    PolicySyncResult,
    ResourceType,
    SeverityLevel,
} from "../utils/types.js";
import { formatShortDate } from "../utils/utils.js";

type BlockDetails = {
    policyId?: string;
    severity?: SeverityLevel;
    endIndex: number;
};

const LINE_BREAK_PATTERN = /\r?\n/;
const PACKAGE_PATTERN = /^package\s+([A-Za-z0-9_.]+)/m;
const POLICY_COMMENT_PATTERN = /^#\s*Policy\s+([A-Za-z0-9_-]+)\s*:\s*(.+)$/i;
const RULE_HEAD_PATTERN = /^(violations|deny)\s+contains\b/;
const POLICY_ID_FIELD_PATTERN = /"policy_id"\s*:\s*"([^"]+)"/;
const SEVERITY_FIELD_PATTERN = /"severity"\s*:\s*"(High|Medium|Low)"/;
const MAKE_FINDING_PATTERN = /make_finding\(\s*"([^"]+)"\s*,\s*"(High|Medium|Low)"/;
const TRAILING_PERIOD_PATTERN = /\.$/;

const DEFAULT_FALLBACK_SEVERITY: SeverityLevel = "Medium";
const FIRST_LINE = 1;

function getPolicyBlockDetails(lines: string[], startIndex: number): BlockDetails {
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

        const severityMatch = SEVERITY_FIELD_PATTERN.exec(lineText);

        if (severityMatch && !severity) {
            severity = severityMatch[1] as SeverityLevel;
        }

        const findingMatch = MAKE_FINDING_PATTERN.exec(lineText);

        if (findingMatch && !policyId) {
            policyId = findingMatch[1];
        }

        if (findingMatch && !severity) {
            severity = findingMatch[2] as SeverityLevel;
        }

        for (const character of lineText) {
            if (character === "{") {
                braceDepth += 1;
                hasStartedBlock = true;
            } else if (character === "}") {
                braceDepth -= 1;
            }
        }

        const isBlockClosed = hasStartedBlock && braceDepth <= 0;

        if (isBlockClosed) {
            return { policyId, severity, endIndex: index };
        }
    }

    return { policyId, severity, endIndex: lines.length - 1 };
}

// Comments may sit above helper rules rather than directly above the violation block,
// so they are matched to blocks by policy id instead of by position.
function getPolicyComments(lines: string[]): Map<string, string> {
    const policyTexts = new Map<string, string>();

    for (const lineText of lines) {
        const trimmedLine = lineText.trim();
        const commentMatch = POLICY_COMMENT_PATTERN.exec(trimmedLine);

        if (!commentMatch) {
            continue;
        }

        const policyId = commentMatch[1];
        const policyText = commentMatch[2].trim().replace(TRAILING_PERIOD_PATTERN, "");

        policyTexts.set(policyId, policyText);
    }

    return policyTexts;
}

// The single place that turns Rego into metadata. The AI agent will take this over later.
function createPolicyMetadata(code: string, fileName: string): PolicyMetadataEntry[] {
    const lines = code.split(LINE_BREAK_PATTERN);
    const policyTexts = getPolicyComments(lines);
    const seenPolicyIds = new Set<string>();
    const metadata: PolicyMetadataEntry[] = [];

    for (let index = 0; index < lines.length; index += 1) {
        const trimmedLine = lines[index].trim();
        const isRuleHead = RULE_HEAD_PATTERN.test(trimmedLine);

        if (!isRuleHead) {
            continue;
        }

        const blockDetails = getPolicyBlockDetails(lines, index);
        const policyId = blockDetails.policyId;

        index = blockDetails.endIndex;

        if (!policyId) {
            continue;
        }

        const isDuplicate = seenPolicyIds.has(policyId);

        if (isDuplicate) {
            continue;
        }

        seenPolicyIds.add(policyId);

        const policyText = policyTexts.get(policyId) ?? `Policy rule ${policyId}`;
        const severity = blockDetails.severity ?? DEFAULT_FALLBACK_SEVERITY;

        metadata.push({ id: policyId, text: policyText, severity, file: fileName });
    }

    return metadata;
}

// The comment line comes before the policy_id field, so the comment wins when both exist.
function getPolicyLine(code: string, policyId: string): number {
    const lines = code.split(LINE_BREAK_PATTERN);

    for (let index = 0; index < lines.length; index += 1) {
        const lineText = lines[index];
        const commentMatch = POLICY_COMMENT_PATTERN.exec(lineText.trim());
        const idMatch = POLICY_ID_FIELD_PATTERN.exec(lineText);
        const isCommentForPolicy = commentMatch !== null && commentMatch[1] === policyId;
        const isIdFieldForPolicy = idMatch !== null && idMatch[1] === policyId;

        if (isCommentForPolicy || isIdFieldForPolicy) {
            return index + 1;
        }
    }

    return FIRST_LINE;
}

function getPolicyPackageName(code: string): string | null {
    const packageMatch = PACKAGE_PATTERN.exec(code);

    if (!packageMatch) {
        return null;
    }

    return packageMatch[1];
}

function createPolicyRecord(
    policyFile: PolicyFileEntry,
    resourceType: ResourceType,
    code: string,
): PolicyFileRecord {
    const rules: PolicyRuleItem[] = [];

    for (const entry of policyFile.metadata) {
        const ruleLine = getPolicyLine(code, entry.id);

        rules.push({
            id: entry.id,
            severity: entry.severity,
            title: entry.text,
            line: ruleLine,
        });
    }

    const updatedAt = new Date(policyFile.updatedAt);
    const policyRecord: PolicyFileRecord = {
        id: resourceType.id,
        resourceTypeId: resourceType.id,
        fileName: policyFile.fileName,
        packageName: resourceType.opaPackage,
        filePath: `${POLICY_BUCKET}/${policyFile.storagePath}`,
        appliesTo: [resourceType.name],
        appliesToSummary: resourceType.name,
        updatedDate: formatShortDate(updatedAt),
        updatedBy: policyFile.updatedBy,
        code,
        rules,
    };

    return policyRecord;
}

function createPolicyCoverageCards(
    policyRecords: PolicyFileRecord[],
    resourceTypes: ResourceType[],
): PolicyCoverageCard[] {
    const cards: PolicyCoverageCard[] = [];

    for (const resourceType of resourceTypes) {
        const policyRecord = policyRecords.find((record) => record.resourceTypeId === resourceType.id);
        const rules = policyRecord ? policyRecord.rules : [];
        let highCount = 0;
        let mediumCount = 0;
        let lowCount = 0;

        for (const rule of rules) {
            if (rule.severity === "High") {
                highCount += 1;
            } else if (rule.severity === "Medium") {
                mediumCount += 1;
            } else {
                lowCount += 1;
            }
        }

        const hasPolicies = rules.length > 0;
        let subtitle = "No policies yet";

        if (policyRecord && hasPolicies) {
            subtitle = `${highCount} high, ${mediumCount} medium, ${lowCount} low · ${policyRecord.fileName}`;
        }

        cards.push({
            resourceTypeId: resourceType.id,
            resourceType: resourceType.name,
            ruleCount: rules.length,
            subtitle,
            hasPolicies,
        });
    }

    return cards;
}

function createPolicyFailedOutcome(status: PolicySaveOutcome["status"], message: string): PolicySaveOutcome {
    const outcome: PolicySaveOutcome = {
        status,
        message,
        compileErrors: [],
        file: null,
    };

    return outcome;
}

export async function getPolicyRecords(): Promise<PolicyFileRecord[]> {
    const policyFiles = await PolicyRepository.listPolicyFiles();
    const resourceTypes = await ResourceTypeRepository.listResourceTypes();
    const policyRecords: PolicyFileRecord[] = [];

    for (const policyFile of policyFiles) {
        const resourceType = resourceTypes.find((candidate) => candidate.id === policyFile.resourceTypeId);

        if (!resourceType) {
            continue;
        }

        const code = await PolicyRepository.downloadPolicyCode(policyFile.storagePath);
        const policyRecord = createPolicyRecord(policyFile, resourceType, code);

        policyRecords.push(policyRecord);
    }

    return policyRecords;
}

export async function getPolicyRecord(resourceTypeId: string): Promise<PolicyFileRecord | null> {
    const policyFile = await PolicyRepository.findPolicyFile(resourceTypeId);

    if (!policyFile) {
        return null;
    }

    const resourceType = await ResourceTypeRepository.findResourceType(resourceTypeId);

    if (!resourceType) {
        return null;
    }

    const code = await PolicyRepository.downloadPolicyCode(policyFile.storagePath);
    const policyRecord = createPolicyRecord(policyFile, resourceType, code);

    return policyRecord;
}

export async function getPolicyFileCount(): Promise<number> {
    const policyFiles = await PolicyRepository.listPolicyFiles();

    return policyFiles.length;
}

export async function getPolicyOverview(): Promise<{ files: PolicyFileRecord[]; coverage: PolicyCoverageCard[] }> {
    const policyRecords = await getPolicyRecords();
    const resourceTypes = await ResourceTypeRepository.listResourceTypes();
    const coverageCards = createPolicyCoverageCards(policyRecords, resourceTypes);

    return { files: policyRecords, coverage: coverageCards };
}

// OPA is the gatekeeper: the file is only stored once the module has compiled there,
// so a rejected edit leaves both storage and the running policy untouched.
async function savePolicyCode(
    resourceType: ResourceType,
    code: string,
    existingFile: PolicyFileEntry | null,
): Promise<PolicySaveOutcome> {
    const packageName = getPolicyPackageName(code);
    const hasExpectedPackage = packageName === resourceType.opaPackage;

    if (!hasExpectedPackage) {
        const packageMessage = `A ${resourceType.name} policy must declare "package ${resourceType.opaPackage}"`;

        return createPolicyFailedOutcome("invalid", packageMessage);
    }

    const installResult = await OpaRepository.installPolicy(resourceType.id, code);

    if (!installResult.isInstalled) {
        return {
            status: "invalid",
            message: installResult.message,
            compileErrors: installResult.compileErrors,
            file: null,
        };
    }

    const fileName = existingFile ? existingFile.fileName : `${resourceType.id}${REGO_EXTENSION}`;
    const storagePath = existingFile ? existingFile.storagePath : fileName;
    const metadata = createPolicyMetadata(code, fileName);

    await PolicyRepository.uploadPolicyCode(storagePath, code);

    const savedFile = await PolicyRepository.upsertPolicyFile(
        resourceType.id,
        fileName,
        storagePath,
        metadata,
        DEFAULT_UPDATED_BY,
    );
    const policyRecord = createPolicyRecord(savedFile, resourceType, code);

    return {
        status: "saved",
        message: installResult.message,
        compileErrors: [],
        file: policyRecord,
    };
}

export async function createPolicyFile(resourceTypeId: string, code: string): Promise<PolicySaveOutcome> {
    const resourceType = await ResourceTypeRepository.findResourceType(resourceTypeId);

    if (!resourceType) {
        return createPolicyFailedOutcome("not_found", `There is no resource type named "${resourceTypeId}"`);
    }

    const existingFile = await PolicyRepository.findPolicyFile(resourceTypeId);

    if (existingFile) {
        return createPolicyFailedOutcome("conflict", `${resourceType.name} already has a policy file (${existingFile.fileName})`);
    }

    const outcome = await savePolicyCode(resourceType, code, null);

    return outcome;
}

export async function updatePolicyFile(resourceTypeId: string, code: string): Promise<PolicySaveOutcome> {
    const resourceType = await ResourceTypeRepository.findResourceType(resourceTypeId);

    if (!resourceType) {
        return createPolicyFailedOutcome("not_found", `There is no resource type named "${resourceTypeId}"`);
    }

    const existingFile = await PolicyRepository.findPolicyFile(resourceTypeId);

    if (!existingFile) {
        return createPolicyFailedOutcome("not_found", `There is no policy file for "${resourceTypeId}"`);
    }

    const outcome = await savePolicyCode(resourceType, code, existingFile);

    return outcome;
}

// Policies that exist in OPA but are no longer stored are left over from earlier runs
// (the old shared "common" module, for one), so OPA is trimmed back to match the database.
async function deletePolicyStaleOpaModules(storedPolicyIds: string[]): Promise<string[]> {
    const opaPolicyIds = await OpaRepository.listOpaPolicyIds();
    const removedIds: string[] = [];

    for (const opaPolicyId of opaPolicyIds) {
        const isStored = storedPolicyIds.includes(opaPolicyId);

        if (!isStored) {
            await OpaRepository.deleteOpaPolicy(opaPolicyId);
            removedIds.push(opaPolicyId);
        }
    }

    return removedIds;
}

export async function syncPolicyFilesToOpa(): Promise<PolicySyncResult> {
    const policyRecords = await getPolicyRecords();
    const storedPolicyIds = policyRecords.map((record) => record.id);
    const installedIds: string[] = [];
    const failedPolicies: PolicySyncFailure[] = [];

    for (const policyRecord of policyRecords) {
        const installResult = await OpaRepository.installPolicy(policyRecord.id, policyRecord.code);

        if (installResult.isInstalled) {
            installedIds.push(policyRecord.id);
        } else {
            failedPolicies.push({
                id: policyRecord.id,
                message: installResult.message,
                compileErrors: installResult.compileErrors,
            });
        }
    }

    const removedIds = await deletePolicyStaleOpaModules(storedPolicyIds);

    return { installedIds, removedIds, failedPolicies };
}

export function createPolicySaveResponse(
    context: Context,
    outcome: PolicySaveOutcome,
    successStatus: ContentfulStatusCode,
): Response {
    switch (outcome.status) {
        case "saved":
            return context.json(
                {
                    id: outcome.file?.id,
                    file: outcome.file,
                    message: outcome.message,
                },
                successStatus,
            );
        case "invalid":
            return context.json({ message: outcome.message, errors: outcome.compileErrors }, HTTP_BAD_REQUEST);
        case "not_found":
            return context.json({ message: outcome.message }, HTTP_NOT_FOUND);
        case "conflict":
            return context.json({ message: outcome.message }, HTTP_CONFLICT);
    }
}

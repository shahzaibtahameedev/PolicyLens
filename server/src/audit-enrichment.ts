import { JSON_INDENT } from "./constants.js";
import type { AuditFinding, PolicyFileRecord, SeverityLevel, Violation } from "./types.js";

interface PolicyGuidance {
    explanation: string;
    ruleDescription: string;
    expectedJson: string;
    fixSummary: string;
    buildFixCommand: (resourceName: string, resourceGroup: string) => string;
}

const RESOURCE_GROUP_PATTERN = /\/resourceGroups\/([^/]+)\//i;
const DEFAULT_RESOURCE_GROUP = "rg-default";

const POLICY_GUIDANCE_MAP: Record<string, PolicyGuidance> = {
    "01": {
        explanation:
            "Required governance tags Owner and Environment must both be present with non-empty values so cost allocation and incident routing work reliably.",
        ruleDescription: "Both Owner and Environment tags must be present and non-blank",
        expectedJson: '"tags": {\n  "Owner": "<any>",\n  "Environment": "<any>"\n}',
        fixSummary: "Add or rename the missing Owner / Environment tags on the resource.",
        buildFixCommand: (name, group) =>
            `az storage account update -n ${name} -g ${group} --tags Owner=platform-team Environment=Prod`,
    },
    "02": {
        explanation:
            "Secure transfer is disabled on this storage account, allowing unencrypted HTTP requests that expose credentials and data in transit.",
        ruleDescription: "supportsHttpsTrafficOnly must be true",
        expectedJson: '"properties": {\n  "supportsHttpsTrafficOnly": true\n}',
        fixSummary: "Require HTTPS-only traffic for all REST API requests.",
        buildFixCommand: (name, group) => `az storage account update -n ${name} -g ${group} --https-only true`,
    },
    "03": {
        explanation:
            "Clients can negotiate deprecated TLS 1.0 or TLS 1.1 connections with known cryptographic weaknesses.",
        ruleDescription: "minimumTlsVersion must be TLS1_2 or TLS1_3",
        expectedJson: '"properties": {\n  "minimumTlsVersion": "TLS1_2"\n}',
        fixSummary: "Raise the minimum supported TLS version to TLS1_2.",
        buildFixCommand: (name, group) => `az storage account update -n ${name} -g ${group} --min-tls-version TLS1_2`,
    },
    "04": {
        explanation:
            "The storage account permits anonymous public access at the account level. Any container configured with public access exposes blobs directly on the internet without authentication.",
        ruleDescription: "allowBlobPublicAccess must be set to false",
        expectedJson: '"properties": {\n  "allowBlobPublicAccess": false\n}',
        fixSummary: "Disable anonymous blob public access on the storage account.",
        buildFixCommand: (name, group) =>
            `az storage account update -n ${name} -g ${group} --allow-blob-public-access false`,
    },
    "05": {
        explanation:
            "The storage account firewall default action is set to Allow and public network access is enabled, permitting traffic from all external IP ranges.",
        ruleDescription: "publicNetworkAccess must be Disabled or networkAcls.defaultAction must equal Deny",
        expectedJson: '"networkAcls": {\n  "defaultAction": "Deny"\n}',
        fixSummary: "Set the network ACL default action to Deny and allowlist trusted virtual networks.",
        buildFixCommand: (name, group) => `az storage account update -n ${name} -g ${group} --default-action Deny`,
    },
    "06": {
        explanation:
            "Storage account access keys older than 90 days increase the blast radius if a shared key leaks.",
        ruleDescription: "All active access keys must be rotated within 90 days",
        expectedJson: '"keyCreationTime": {\n  "key1": "<within 90 days>",\n  "key2": "<within 90 days>"\n}',
        fixSummary: "Regenerate stale access keys or migrate connected services to Entra ID.",
        buildFixCommand: (name, group) =>
            `az storage account keys renew -n ${name} -g ${group} --key primary`,
    },
    "07": {
        explanation:
            "Operators browsing data in the Azure portal default to shared access key authorization instead of Microsoft Entra ID RBAC.",
        ruleDescription: "defaultToOAuthAuthentication should be true",
        expectedJson: '"properties": {\n  "defaultToOAuthAuthentication": true\n}',
        fixSummary: "Enable Entra ID default authentication in the Azure portal.",
        buildFixCommand: (name, group) => `az storage account update -n ${name} -g ${group} --default-to-oauth true`,
    },
};

function parseSeverity(rawSeverity: string): SeverityLevel {
    if (rawSeverity === "High" || rawSeverity === "Medium" || rawSeverity === "Low") {
        return rawSeverity;
    }

    return "Medium";
}

function extractResourceGroup(resource: Record<string, unknown>): string {
    const resourceId = typeof resource["id"] === "string" ? resource["id"] : "";
    const match = RESOURCE_GROUP_PATTERN.exec(resourceId);

    if (match) {
        return match[1];
    }

    const explicitGroup = typeof resource["resourceGroup"] === "string" ? resource["resourceGroup"] : "";

    if (explicitGroup) {
        return explicitGroup;
    }

    return DEFAULT_RESOURCE_GROUP;
}

function formatActualJson(field: string, actual: unknown): string {
    const formattedValue = JSON.stringify(actual, null, JSON_INDENT);

    if (formattedValue === undefined) {
        return `"${field}": null`;
    }

    return `"${field}": ${formattedValue}`;
}

function formatResourceTypeLabel(azureType: string): string {
    const lower = azureType.toLowerCase();

    if (lower.includes("storageaccounts")) {
        return "Storage Account";
    }

    if (lower.includes("workflows")) {
        return "Logic App";
    }

    if (lower.includes("sites")) {
        return "Function App";
    }

    return azureType;
}

// Policy ids repeat across files, so the lookup is limited to the audited type's own file.
function findRuleSource(
    policyRecord: PolicyFileRecord | null,
    policyId: string,
): { title: string; filePath: string; fileName: string; lineStart: number; lineEnd: number } {
    if (!policyRecord) {
        return {
            title: `Policy ${policyId}`,
            filePath: "",
            fileName: "",
            lineStart: 1,
            lineEnd: 10,
        };
    }

    const rule = policyRecord.rules.find((entry) => entry.id === policyId);

    if (!rule) {
        return {
            title: `Policy ${policyId}`,
            filePath: policyRecord.filePath,
            fileName: policyRecord.fileName,
            lineStart: 1,
            lineEnd: 10,
        };
    }

    return {
        title: rule.title,
        filePath: policyRecord.filePath,
        fileName: policyRecord.fileName,
        lineStart: rule.line,
        lineEnd: rule.line + 8,
    };
}

function detectAiJudgmentCall(
    violation: Violation,
    resource: Record<string, unknown>,
): { isAiJudgmentCall: boolean; aiConfidencePercent?: number; aiNote?: string; explanationOverride?: string } {
    if (violation.policy_id !== "01") {
        return { isAiJudgmentCall: false };
    }

    const tags = resource["tags"];
    const isTagObject = typeof tags === "object" && tags !== null && !Array.isArray(tags);

    if (!isTagObject) {
        return { isAiJudgmentCall: false };
    }

    const tagRecord = tags as Record<string, unknown>;
    const tagKeys = Object.keys(tagRecord);
    const hasNearEnvTag = tagKeys.some((key) => {
        const lower = key.toLowerCase();

        return key !== "Environment" && (lower === "env" || lower === "environment" || lower === "stage");
    });

    if (!hasNearEnvTag) {
        return { isAiJudgmentCall: false };
    }

    return {
        isAiJudgmentCall: true,
        aiConfidencePercent: 72,
        aiNote: "OPA failed this check on an exact tag-name match. The agent thinks the intent is probably met, but a reviewer should decide.",
        explanationOverride:
            "A lowercase or abbreviated environment tag exists, but it does not match the exact required `Environment` tag name. Tools that route costs and alerts by `Environment` won't match this resource.",
    };
}

export function enrichViolations(
    violations: Violation[],
    resource: Record<string, unknown>,
    resourceName: string,
    idPrefix: string,
    policyRecord: PolicyFileRecord | null,
): AuditFinding[] {
    const resourceGroup = extractResourceGroup(resource);
    const findings: AuditFinding[] = [];

    for (let index = 0; index < violations.length; index += 1) {
        const violation = violations[index];
        const source = findRuleSource(policyRecord, violation.policy_id);
        const guidance = POLICY_GUIDANCE_MAP[violation.policy_id];
        const aiCheck = detectAiJudgmentCall(violation, resource);

        const explanation = aiCheck.explanationOverride ?? guidance?.explanation ?? violation.message;
        const ruleDescription = guidance?.ruleDescription ?? source.title;
        const expectedJson = guidance?.expectedJson ?? '"compliant": true';
        const fixSummary = guidance?.fixSummary ?? `Update ${violation.field} to satisfy policy ${violation.policy_id}.`;
        const fixCommand = guidance
            ? guidance.buildFixCommand(resourceName, resourceGroup)
            : `az resource update --name ${resourceName} --resource-group ${resourceGroup}`;

        findings.push({
            id: `${idPrefix}-${index + 1}`,
            policyId: violation.policy_id,
            policyTitle: source.title,
            severity: parseSeverity(violation.severity),
            resourceName,
            resourceType: formatResourceTypeLabel(violation.resource_type),
            resourceGroup,
            reason: violation.message,
            explanation,
            fieldChecked: violation.field,
            ruleDescription,
            actualJson: formatActualJson(violation.field, violation.actual),
            expectedJson,
            fixSummary,
            fixCommand,
            regoFilePath: source.filePath,
            regoFileName: source.fileName,
            regoLineStart: source.lineStart,
            regoLineEnd: source.lineEnd,
            isAiJudgmentCall: aiCheck.isAiJudgmentCall,
            aiConfidencePercent: aiCheck.aiConfidencePercent,
            aiNote: aiCheck.aiNote,
            aiDecision: "pending",
        });
    }

    return findings;
}

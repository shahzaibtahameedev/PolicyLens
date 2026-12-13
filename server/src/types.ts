export type SeverityLevel = "High" | "Medium" | "Low";

export type AuditSourceType = "Upload" | "Azure";

export type AiDecision = "pending" | "accepted" | "kept";

export type ResourceType = {
    id: string;
    shortCode: string;
    name: string;
    armType: string;
    opaPackage: string;
    sortOrder: number;
};

// One entry per policy inside a Rego file. Stored as jsonb on policy_files.metadata.
export type PolicyMetadataEntry = {
    id: string;
    text: string;
    severity: SeverityLevel;
    file: string;
};

export type PolicyFileEntry = {
    resourceTypeId: string;
    fileName: string;
    storagePath: string;
    metadata: PolicyMetadataEntry[];
    updatedBy: string;
    updatedAt: string;
};

export type PolicySaveStatus = "saved" | "invalid" | "not_found" | "conflict";

export type PolicySaveOutcome = {
    status: PolicySaveStatus;
    message: string;
    compileErrors: OpaCompileError[];
    file: PolicyFileRecord | null;
};

export interface PolicyRuleItem {
    id: string;
    severity: SeverityLevel;
    title: string;
    line: number;
}

export interface PolicyFileRecord {
    id: string;
    resourceTypeId: string;
    fileName: string;
    packageName: string;
    filePath: string;
    appliesTo: string[];
    appliesToSummary: string;
    updatedDate: string;
    updatedBy: string;
    code: string;
    rules: PolicyRuleItem[];
}

export interface PolicyCoverageCard {
    resourceTypeId: string;
    resourceType: string;
    ruleCount: number;
    subtitle: string;
    hasPolicies: boolean;
}

export interface PoliciesListResponse {
    files: PolicyFileRecord[];
    coverage: PolicyCoverageCard[];
    opaEndpoint: string;
}

export interface OpaErrorLocation {
    file?: string;
    row: number;
    col: number;
}

export interface OpaCompileError {
    code: string;
    message: string;
    location?: OpaErrorLocation;
}

export interface OpaInstallResult {
    isInstalled: boolean;
    message: string;
    compileErrors: OpaCompileError[];
}

export interface PolicySyncFailure {
    id: string;
    message: string;
    compileErrors: OpaCompileError[];
}

export interface PolicySyncResult {
    installedIds: string[];
    removedIds: string[];
    failedPolicies: PolicySyncFailure[];
}

export interface ResourceSummary {
    id: string;
    fileName: string;
    name: string;
    type: string;
    location: string;
    tags: Record<string, string>;
}

// Field names match what the Rego rules emit, so they stay snake_case.
export interface Violation {
    policy_id: string;
    severity: string;
    resource: string;
    resource_type: string;
    field: string;
    actual: unknown;
    message: string;
}

export interface AuditEvaluation {
    violations: Violation[];
    isCompliant: boolean;
    evaluationMs: number;
}

export interface AuditResult {
    resourceId: string;
    resourceName: string;
    resourceType: string;
    isCompliant: boolean;
    violations: Violation[];
    evaluationMs: number;
    evaluatedAt: string;
}

export interface AuditPolicyRule {
    id: string;
    title: string;
    severity: SeverityLevel;
    fileName: string;
}

export interface ResourceTypeOption {
    id: string;
    shortCode: string;
    name: string;
    azureType: string;
    policyCount: number;
    policyFilesLabel: string;
    opaPackage: string;
    isEnabled: boolean;
    policies: AuditPolicyRule[];
}

export interface AzureAccountInfo {
    initials: string;
    displayName: string;
    email: string;
    directoryName: string;
    roleLabel: string;
}

export interface AzureSubscriptionOption {
    id: string;
    name: string;
    shortId: string;
}

export interface AzureResourceRow {
    id: string;
    name: string;
    resourceGroup: string;
    location: string;
    lastModified: string;
    selected: boolean;
}

export interface AuditFinding {
    id: string;
    policyId: string;
    policyTitle: string;
    severity: SeverityLevel;
    resourceName: string;
    resourceType: string;
    resourceGroup: string;
    reason: string;
    explanation: string;
    fieldChecked: string;
    ruleDescription: string;
    actualJson: string;
    expectedJson: string;
    fixSummary: string;
    fixCommand: string;
    regoFilePath: string;
    regoFileName: string;
    regoLineStart: number;
    regoLineEnd: number;
    isAiJudgmentCall: boolean;
    aiConfidencePercent?: number;
    aiNote?: string;
    aiDecision: AiDecision;
}

export interface AuditResourceSummary {
    name: string;
    high: number;
    medium: number;
    low: number;
    isCompliant: boolean;
}

export interface AuditRunRecord {
    id: string;
    timestampLabel: string;
    evaluatedAt: string;
    resourceTypeId: string;
    resourceTypeName: string;
    source: AuditSourceType;
    sourceLabel: string;
    policyCount: number;
    totalChecks: number;
    resourceCount: number;
    resources: AuditResourceSummary[];
    findings: AuditFinding[];
    evaluationMs: number;
}

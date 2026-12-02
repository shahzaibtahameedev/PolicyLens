import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_UPDATED_BY, POLICIES_DIR, REGO_EXTENSION, TEST_FILE_SUFFIX } from "./constants.js";
import { extractPackageName, extractResourceTypes, extractRules } from "./policy-parser.js";
import type { PolicyFile, PolicyFileRecord } from "./types.js";

function buildPolicyFilePath(policyId: string): string {
    const policyFilePath = join(POLICIES_DIR, `${policyId}${REGO_EXTENSION}`);

    return policyFilePath;
}

function formatUpdatedDate(date: Date): string {
    const formatted = date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });

    return formatted;
}

export function readPolicyFileNames(): string[] {
    const directoryEntries = readdirSync(POLICIES_DIR);
    const policyFileNames = directoryEntries.filter((fileName) => {
        const isRegoFile = fileName.endsWith(REGO_EXTENSION);
        const isTestFile = fileName.endsWith(TEST_FILE_SUFFIX);

        return isRegoFile && !isTestFile;
    });

    policyFileNames.sort((first, second) => first.localeCompare(second));

    return policyFileNames;
}

export function readPolicies(): PolicyFile[] {
    const policyFileNames = readPolicyFileNames();
    const policies: PolicyFile[] = [];

    for (const fileName of policyFileNames) {
        const policyFilePath = join(POLICIES_DIR, fileName);
        const text = readFileSync(policyFilePath, "utf8");
        const id = fileName.slice(0, -REGO_EXTENSION.length);

        policies.push({ id, fileName, text });
    }

    return policies;
}

export function buildPolicyRecord(policyId: string): PolicyFileRecord {
    const fileName = `${policyId}${REGO_EXTENSION}`;
    const policyFilePath = buildPolicyFilePath(policyId);
    const code = readFileSync(policyFilePath, "utf8");
    const stats = statSync(policyFilePath);
    const packageName = extractPackageName(code);
    const rules = extractRules(code);
    const appliesTo = extractResourceTypes(code, fileName);
    const appliesToSummary = appliesTo.join(", ");
    const updatedDate = formatUpdatedDate(stats.mtime);

    return {
        id: policyId,
        fileName,
        packageName,
        filePath: `policies/${fileName}`,
        appliesTo,
        appliesToSummary,
        updatedDate,
        updatedBy: DEFAULT_UPDATED_BY,
        code,
        rules,
    };
}

export function readPolicyRecords(): PolicyFileRecord[] {
    const policyFileNames = readPolicyFileNames();
    const records: PolicyFileRecord[] = [];

    for (const fileName of policyFileNames) {
        const policyId = fileName.slice(0, -REGO_EXTENSION.length);
        const record = buildPolicyRecord(policyId);

        records.push(record);
    }

    return records;
}

export function policyFileExists(policyId: string): boolean {
    const policyFilePath = buildPolicyFilePath(policyId);
    const fileExists = existsSync(policyFilePath);

    return fileExists;
}

export function writePolicyFile(policyId: string, regoText: string): void {
    const policyFilePath = buildPolicyFilePath(policyId);

    writeFileSync(policyFilePath, regoText, "utf8");
}

import {
    buildCoverageCards,
    buildFailedOutcome,
    buildPolicyMetadata,
    buildPolicyRecord,
    extractPackageName,
} from "../helpers/policy-helper.js";
import { OpaRepository } from "../repository/opa.js";
import { PolicyRepository } from "../repository/policy.js";
import { ResourceTypeRepository } from "../repository/resource-type.js";
import { DEFAULT_UPDATED_BY, REGO_EXTENSION } from "../utils/constants.js";
import type {
    PolicyCoverageCard,
    PolicyFileEntry,
    PolicyFileRecord,
    PolicySaveOutcome,
    PolicySyncFailure,
    PolicySyncResult,
    ResourceType,
} from "../utils/types.js";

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
        const policyRecord = buildPolicyRecord(policyFile, resourceType, code);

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
    const policyRecord = buildPolicyRecord(policyFile, resourceType, code);

    return policyRecord;
}

export async function getPolicyFileCount(): Promise<number> {
    const policyFiles = await PolicyRepository.listPolicyFiles();

    return policyFiles.length;
}

export async function getPolicyOverview(): Promise<{ files: PolicyFileRecord[]; coverage: PolicyCoverageCard[] }> {
    const policyRecords = await getPolicyRecords();
    const resourceTypes = await ResourceTypeRepository.listResourceTypes();
    const coverageCards = buildCoverageCards(policyRecords, resourceTypes);

    return { files: policyRecords, coverage: coverageCards };
}

// OPA is the gatekeeper: the file is only stored once the module has compiled there,
// so a rejected edit leaves both storage and the running policy untouched.
async function savePolicyCode(
    resourceType: ResourceType,
    code: string,
    existingFile: PolicyFileEntry | null,
): Promise<PolicySaveOutcome> {
    const packageName = extractPackageName(code);
    const hasExpectedPackage = packageName === resourceType.opaPackage;

    if (!hasExpectedPackage) {
        const packageMessage = `A ${resourceType.name} policy must declare "package ${resourceType.opaPackage}"`;

        return buildFailedOutcome("invalid", packageMessage);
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
    const metadata = buildPolicyMetadata(code, fileName);

    await PolicyRepository.uploadPolicyCode(storagePath, code);

    const savedFile = await PolicyRepository.upsertPolicyFile(
        resourceType.id,
        fileName,
        storagePath,
        metadata,
        DEFAULT_UPDATED_BY,
    );
    const policyRecord = buildPolicyRecord(savedFile, resourceType, code);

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
        return buildFailedOutcome("not_found", `There is no resource type named "${resourceTypeId}"`);
    }

    const existingFile = await PolicyRepository.findPolicyFile(resourceTypeId);

    if (existingFile) {
        return buildFailedOutcome("conflict", `${resourceType.name} already has a policy file (${existingFile.fileName})`);
    }

    const outcome = await savePolicyCode(resourceType, code, null);

    return outcome;
}

export async function updatePolicyFile(resourceTypeId: string, code: string): Promise<PolicySaveOutcome> {
    const resourceType = await ResourceTypeRepository.findResourceType(resourceTypeId);

    if (!resourceType) {
        return buildFailedOutcome("not_found", `There is no resource type named "${resourceTypeId}"`);
    }

    const existingFile = await PolicyRepository.findPolicyFile(resourceTypeId);

    if (!existingFile) {
        return buildFailedOutcome("not_found", `There is no policy file for "${resourceTypeId}"`);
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

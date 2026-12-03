import { readPolicyRecords } from "./policy-files.js";
import type {
    AuditPolicyRule,
    AzureAccountInfo,
    AzureResourceRow,
    AzureSubscriptionOption,
    ResourceTypeOption,
} from "./types.js";

interface ResourceTypeDefinition {
    id: string;
    shortCode: string;
    name: string;
    azureType: string;
}

interface AzureSeedResource {
    subscriptionId: string;
    resourceTypeId: string;
    row: AzureResourceRow;
    armPayload: Record<string, unknown>;
}

const RESOURCE_TYPE_DEFINITIONS: ResourceTypeDefinition[] = [
    {
        id: "storage",
        shortCode: "SA",
        name: "Storage Account",
        azureType: "Microsoft.Storage/storageAccounts",
    },
    {
        id: "function-app",
        shortCode: "FA",
        name: "Function App",
        azureType: "Microsoft.Web/sites (functionapp)",
    },
    {
        id: "logic-app",
        shortCode: "LA",
        name: "Logic App",
        azureType: "Microsoft.Logic/workflows",
    },
    {
        id: "app-service",
        shortCode: "AS",
        name: "App Service",
        azureType: "Microsoft.Web/sites",
    },
];

export const AZURE_MOCK_ACCOUNT: AzureAccountInfo = {
    initials: "MK",
    displayName: "Maya Kessler",
    email: "maya.kessler@contoso-cloud.com",
    directoryName: "Contoso Cloud directory",
    roleLabel: "Signed in · Reader role",
};

export const AZURE_MOCK_SUBSCRIPTIONS: AzureSubscriptionOption[] = [
    {
        id: "8f2c1a7e-4b91",
        name: "Contoso Production",
        shortId: "8f2c1a7e-…-4b91",
    },
    {
        id: "3d9a5e10-9c22",
        name: "Contoso Staging",
        shortId: "3d9a5e10-…-9c22",
    },
];

const AZURE_SEED_RESOURCES: AzureSeedResource[] = [
    {
        subscriptionId: "8f2c1a7e-4b91",
        resourceTypeId: "storage",
        row: {
            id: "az-1",
            name: "stgprodassets01",
            resourceGroup: "rg-prod-weu-01",
            location: "West Europe",
            lastModified: "Nov 20, 2026",
            selected: true,
        },
        armPayload: {
            id: "/subscriptions/8f2c1a7e-4b91/resourceGroups/rg-prod-weu-01/providers/Microsoft.Storage/storageAccounts/stgprodassets01",
            name: "stgprodassets01",
            type: "Microsoft.Storage/storageAccounts",
            location: "westeurope",
            tags: { Owner: "platform-team", env: "Prod" },
            properties: {
                supportsHttpsTrafficOnly: true,
                minimumTlsVersion: "TLS1_2",
                allowBlobPublicAccess: true,
                defaultToOAuthAuthentication: false,
                publicNetworkAccess: "Enabled",
                networkAcls: { defaultAction: "Allow" },
                keyCreationTime: {
                    key1: "2024-03-01T10:00:00Z",
                    key2: "2024-03-01T10:00:00Z",
                },
            },
        },
    },
    {
        subscriptionId: "8f2c1a7e-4b91",
        resourceTypeId: "storage",
        row: {
            id: "az-2",
            name: "stgbackups02",
            resourceGroup: "rg-backup-weu",
            location: "West Europe",
            lastModified: "Nov 12, 2026",
            selected: true,
        },
        armPayload: {
            id: "/subscriptions/8f2c1a7e-4b91/resourceGroups/rg-backup-weu/providers/Microsoft.Storage/storageAccounts/stgbackups02",
            name: "stgbackups02",
            type: "Microsoft.Storage/storageAccounts",
            location: "westeurope",
            tags: { Owner: "backup-ops", Environment: "Prod" },
            properties: {
                supportsHttpsTrafficOnly: false,
                minimumTlsVersion: "TLS1_0",
                allowBlobPublicAccess: false,
                defaultToOAuthAuthentication: false,
                publicNetworkAccess: "Enabled",
                networkAcls: { defaultAction: "Allow" },
                keyCreationTime: {
                    key1: "2026-11-01T10:00:00Z",
                    key2: "2026-11-01T10:00:00Z",
                },
            },
        },
    },
    {
        subscriptionId: "8f2c1a7e-4b91",
        resourceTypeId: "storage",
        row: {
            id: "az-3",
            name: "stglogsweu01",
            resourceGroup: "rg-monitoring-weu",
            location: "West Europe",
            lastModified: "Oct 30, 2026",
            selected: true,
        },
        armPayload: {
            id: "/subscriptions/8f2c1a7e-4b91/resourceGroups/rg-monitoring-weu/providers/Microsoft.Storage/storageAccounts/stglogsweu01",
            name: "stglogsweu01",
            type: "Microsoft.Storage/storageAccounts",
            location: "westeurope",
            tags: { Environment: "Prod" },
            properties: {
                supportsHttpsTrafficOnly: true,
                minimumTlsVersion: "TLS1_2",
                allowBlobPublicAccess: true,
                defaultToOAuthAuthentication: true,
                publicNetworkAccess: "Disabled",
                networkAcls: { defaultAction: "Deny" },
                keyCreationTime: {
                    key1: "2026-11-01T10:00:00Z",
                    key2: "2024-04-12T08:00:00Z",
                },
            },
        },
    },
    {
        subscriptionId: "8f2c1a7e-4b91",
        resourceTypeId: "storage",
        row: {
            id: "az-4",
            name: "stgarchive03",
            resourceGroup: "rg-archive-neu",
            location: "North Europe",
            lastModified: "Sep 18, 2026",
            selected: true,
        },
        armPayload: {
            id: "/subscriptions/8f2c1a7e-4b91/resourceGroups/rg-archive-neu/providers/Microsoft.Storage/storageAccounts/stgarchive03",
            name: "stgarchive03",
            type: "Microsoft.Storage/storageAccounts",
            location: "northeurope",
            tags: { Owner: "archive-team", Environment: "Prod" },
            properties: {
                supportsHttpsTrafficOnly: true,
                minimumTlsVersion: "TLS1_2",
                allowBlobPublicAccess: false,
                defaultToOAuthAuthentication: true,
                publicNetworkAccess: "Disabled",
                networkAcls: { defaultAction: "Deny" },
                keyCreationTime: {
                    key1: "2026-11-15T10:00:00Z",
                    key2: "2026-11-15T10:00:00Z",
                },
            },
        },
    },
    {
        subscriptionId: "8f2c1a7e-4b91",
        resourceTypeId: "storage",
        row: {
            id: "az-5",
            name: "stgdevscratch07",
            resourceGroup: "rg-dev-weu",
            location: "West Europe",
            lastModified: "Nov 25, 2026",
            selected: false,
        },
        armPayload: {
            id: "/subscriptions/8f2c1a7e-4b91/resourceGroups/rg-dev-weu/providers/Microsoft.Storage/storageAccounts/stgdevscratch07",
            name: "stgdevscratch07",
            type: "Microsoft.Storage/storageAccounts",
            location: "westeurope",
            tags: { Owner: "dev-team", Environment: "Dev" },
            properties: {
                supportsHttpsTrafficOnly: true,
                minimumTlsVersion: "TLS1_2",
                allowBlobPublicAccess: false,
                defaultToOAuthAuthentication: true,
                publicNetworkAccess: "Disabled",
                networkAcls: { defaultAction: "Deny" },
                keyCreationTime: {
                    key1: "2026-11-20T10:00:00Z",
                },
            },
        },
    },
    {
        subscriptionId: "8f2c1a7e-4b91",
        resourceTypeId: "storage",
        row: {
            id: "az-6",
            name: "stgcdnstatic04",
            resourceGroup: "rg-web-weu",
            location: "West Europe",
            lastModified: "Aug 2, 2026",
            selected: false,
        },
        armPayload: {
            id: "/subscriptions/8f2c1a7e-4b91/resourceGroups/rg-web-weu/providers/Microsoft.Storage/storageAccounts/stgcdnstatic04",
            name: "stgcdnstatic04",
            type: "Microsoft.Storage/storageAccounts",
            location: "westeurope",
            tags: { Owner: "web-team", Environment: "Prod" },
            properties: {
                supportsHttpsTrafficOnly: true,
                minimumTlsVersion: "TLS1_2",
                allowBlobPublicAccess: true,
                defaultToOAuthAuthentication: true,
                publicNetworkAccess: "Enabled",
                networkAcls: { defaultAction: "Allow" },
                keyCreationTime: {
                    key1: "2026-10-15T10:00:00Z",
                },
            },
        },
    },
    {
        subscriptionId: "3d9a5e10-9c22",
        resourceTypeId: "storage",
        row: {
            id: "az-7",
            name: "stgstgdata01",
            resourceGroup: "rg-stg-weu",
            location: "West Europe",
            lastModified: "Nov 19, 2026",
            selected: true,
        },
        armPayload: {
            id: "/subscriptions/3d9a5e10-9c22/resourceGroups/rg-stg-weu/providers/Microsoft.Storage/storageAccounts/stgstgdata01",
            name: "stgstgdata01",
            type: "Microsoft.Storage/storageAccounts",
            location: "westeurope",
            tags: { Owner: "qa-team" },
            properties: {
                supportsHttpsTrafficOnly: true,
                minimumTlsVersion: "TLS1_2",
                allowBlobPublicAccess: false,
                defaultToOAuthAuthentication: true,
                publicNetworkAccess: "Disabled",
                networkAcls: { defaultAction: "Deny" },
                keyCreationTime: {
                    key1: "2026-11-10T10:00:00Z",
                },
            },
        },
    },
];

export function buildResourceTypeOptions(): ResourceTypeOption[] {
    const policyRecords = readPolicyRecords();
    const options: ResourceTypeOption[] = [];

    for (const definition of RESOURCE_TYPE_DEFINITIONS) {
        const matchingRecords = policyRecords.filter((record) => record.appliesTo.includes(definition.name));
        const policies: AuditPolicyRule[] = [];
        const fileNames: string[] = [];

        for (const record of matchingRecords) {
            fileNames.push(record.fileName);

            for (const rule of record.rules) {
                policies.push({
                    id: rule.id,
                    title: rule.title,
                    severity: rule.severity,
                    fileName: record.fileName,
                });
            }
        }

        policies.sort((first, second) => first.id.localeCompare(second.id));

        const hasPolicies = policies.length > 0;
        const policyFilesLabel = hasPolicies ? fileNames.join(" · ") : "No policies yet";

        options.push({
            id: definition.id,
            shortCode: definition.shortCode,
            name: definition.name,
            azureType: definition.azureType,
            policyCount: policies.length,
            policyFilesLabel,
            isEnabled: hasPolicies,
            policies,
        });
    }

    return options;
}

export function findResourceTypeOption(resourceTypeId: string): ResourceTypeOption | undefined {
    const options = buildResourceTypeOptions();
    const found = options.find((option) => option.id === resourceTypeId);

    return found;
}

export function listAzureResourceRows(subscriptionId: string, resourceTypeId: string): AzureResourceRow[] {
    const matching = AZURE_SEED_RESOURCES.filter((entry) => {
        const matchesSub = !subscriptionId || entry.subscriptionId === subscriptionId;
        const matchesType = !resourceTypeId || entry.resourceTypeId === resourceTypeId;

        return matchesSub && matchesType;
    });

    const rows = matching.map((entry) => entry.row);

    return rows;
}

export function getAzureResourcePayloads(resourceIds: string[]): Record<string, unknown>[] {
    const payloads: Record<string, unknown>[] = [];

    for (const resourceId of resourceIds) {
        const found = AZURE_SEED_RESOURCES.find((entry) => entry.row.id === resourceId);

        if (found) {
            payloads.push(found.armPayload);
        }
    }

    return payloads;
}

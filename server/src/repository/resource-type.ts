import { supabaseAdmin } from "./supabase-client.js";
import type { ResourceType } from "../utils/types.js";

type ResourceTypeRow = {
    id: string;
    short_code: string;
    name: string;
    arm_type: string;
    opa_package: string;
    sort_order: number;
};

const RESOURCE_TYPES_TABLE = "resource_types";

export class ResourceTypeRepository {
    private static mapResourceTypeRow(row: ResourceTypeRow): ResourceType {
        const resourceType: ResourceType = {
            id: row.id,
            shortCode: row.short_code,
            name: row.name,
            armType: row.arm_type,
            opaPackage: row.opa_package,
            sortOrder: row.sort_order,
        };

        return resourceType;
    }

    static async listResourceTypes(): Promise<ResourceType[]> {
        const { data: rows, error } = await supabaseAdmin.from(RESOURCE_TYPES_TABLE).select("*").order("sort_order");

        if (error) {
            throw new Error(`Could not load resource types: ${error.message}`);
        }

        const resourceTypeRows = rows as ResourceTypeRow[];
        const resourceTypes = resourceTypeRows.map((row) => ResourceTypeRepository.mapResourceTypeRow(row));

        return resourceTypes;
    }

    static async countResourceTypes(): Promise<number> {
        const { count, error } = await supabaseAdmin
            .from(RESOURCE_TYPES_TABLE)
            .select("*", { count: "exact", head: true });

        if (error) {
            throw new Error(`Could not count resource types: ${error.message}`);
        }

        const resourceTypeCount = count ?? 0;

        return resourceTypeCount;
    }

    static async findResourceType(resourceTypeId: string): Promise<ResourceType | null> {
        const { data: row, error } = await supabaseAdmin
            .from(RESOURCE_TYPES_TABLE)
            .select("*")
            .eq("id", resourceTypeId)
            .maybeSingle();

        if (error) {
            throw new Error(`Could not load resource type "${resourceTypeId}": ${error.message}`);
        }

        if (!row) {
            return null;
        }

        const resourceType = ResourceTypeRepository.mapResourceTypeRow(row as ResourceTypeRow);

        return resourceType;
    }

    // Several resource types can share one ARM type (Function App and App Service are both
    // Microsoft.Web/sites), so the one with the lowest sort_order wins.
    static async findResourceTypeByArmType(armType: string): Promise<ResourceType | null> {
        const { data: row, error } = await supabaseAdmin
            .from(RESOURCE_TYPES_TABLE)
            .select("*")
            .eq("arm_type", armType)
            .order("sort_order")
            .limit(1)
            .maybeSingle();

        if (error) {
            throw new Error(`Could not look up resource type for "${armType}": ${error.message}`);
        }

        if (!row) {
            return null;
        }

        const resourceType = ResourceTypeRepository.mapResourceTypeRow(row as ResourceTypeRow);

        return resourceType;
    }
}

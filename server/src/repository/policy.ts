import { POLICY_BUCKET, REGO_CONTENT_TYPE } from "../utils/constants.js";
import { supabaseAdmin } from "./supabase-client.js";
import type { PolicyFileEntry, PolicyMetadataEntry } from "../utils/types.js";

type PolicyFileRow = {
    resource_type_id: string;
    file_name: string;
    storage_path: string;
    metadata: PolicyMetadataEntry[];
    updated_by: string;
    updated_at: string;
};

const POLICY_FILES_TABLE = "policy_files";

export class PolicyRepository {
    private static mapPolicyFileRow(row: PolicyFileRow): PolicyFileEntry {
        const policyFile: PolicyFileEntry = {
            resourceTypeId: row.resource_type_id,
            fileName: row.file_name,
            storagePath: row.storage_path,
            metadata: row.metadata,
            updatedBy: row.updated_by,
            updatedAt: row.updated_at,
        };

        return policyFile;
    }

    static async listPolicyFiles(): Promise<PolicyFileEntry[]> {
        const { data: rows, error } = await supabaseAdmin.from(POLICY_FILES_TABLE).select("*").order("file_name");

        if (error) {
            throw new Error(`Could not load policy files: ${error.message}`);
        }

        const policyFileRows = rows as PolicyFileRow[];
        const policyFiles = policyFileRows.map((row) => PolicyRepository.mapPolicyFileRow(row));

        return policyFiles;
    }

    static async findPolicyFile(resourceTypeId: string): Promise<PolicyFileEntry | null> {
        const { data: row, error } = await supabaseAdmin
            .from(POLICY_FILES_TABLE)
            .select("*")
            .eq("resource_type_id", resourceTypeId)
            .maybeSingle();

        if (error) {
            throw new Error(`Could not load the policy file for "${resourceTypeId}": ${error.message}`);
        }

        if (!row) {
            return null;
        }

        const policyFile = PolicyRepository.mapPolicyFileRow(row as PolicyFileRow);

        return policyFile;
    }

    static async upsertPolicyFile(
        resourceTypeId: string,
        fileName: string,
        storagePath: string,
        metadata: PolicyMetadataEntry[],
        updatedBy: string,
    ): Promise<PolicyFileEntry> {
        const updatedAt = new Date().toISOString();
        const { data: row, error } = await supabaseAdmin
            .from(POLICY_FILES_TABLE)
            .upsert(
                {
                    resource_type_id: resourceTypeId,
                    file_name: fileName,
                    storage_path: storagePath,
                    metadata,
                    updated_by: updatedBy,
                    updated_at: updatedAt,
                },
                { onConflict: "resource_type_id" },
            )
            .select("*")
            .single();

        if (error) {
            throw new Error(`Could not save the policy file row for "${resourceTypeId}": ${error.message}`);
        }

        const policyFile = PolicyRepository.mapPolicyFileRow(row as PolicyFileRow);

        return policyFile;
    }

    static async downloadPolicyCode(storagePath: string): Promise<string> {
        const { data: codeBlob, error } = await supabaseAdmin.storage.from(POLICY_BUCKET).download(storagePath);

        if (error) {
            throw new Error(`Could not download "${storagePath}" from storage: ${error.message}`);
        }

        const code = await codeBlob.text();

        return code;
    }

    static async uploadPolicyCode(storagePath: string, code: string): Promise<void> {
        const { error } = await supabaseAdmin.storage.from(POLICY_BUCKET).upload(storagePath, code, {
            upsert: true,
            contentType: REGO_CONTENT_TYPE,
        });

        if (error) {
            throw new Error(`Could not upload "${storagePath}" to storage: ${error.message}`);
        }
    }
}

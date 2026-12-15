import { formatRunTimestamp } from "../utils/utils.js";
import { supabaseAdmin } from "./supabase-client.js";
import type {
    AiDecision,
    AuditFinding,
    AuditResourceSummary,
    AuditRunRecord,
    AuditSourceType,
    SeverityLevel,
} from "../utils/types.js";

type AuditRunRow = {
    id: string;
    evaluated_at: string;
    resource_type_id: string;
    source: AuditSourceType;
    source_label: string;
    policy_count: number;
    total_checks: number;
    resource_count: number;
    evaluation_ms: number;
    resource_summaries: AuditResourceSummary[];
    resource_types: { name: string } | null;
};

type AuditFindingRow = {
    id: string;
    run_id: string;
    position: number;
    policy_id: string;
    policy_title: string;
    severity: SeverityLevel;
    resource_name: string;
    resource_type: string;
    resource_group: string;
    reason: string;
    explanation: string;
    field_checked: string;
    rule_description: string;
    actual_json: string;
    expected_json: string;
    fix_summary: string;
    fix_command: string;
    rego_file_path: string;
    rego_file_name: string;
    rego_line_start: number;
    rego_line_end: number;
    is_ai_judgment_call: boolean;
    ai_confidence_percent: number | null;
    ai_note: string | null;
    ai_decision: AiDecision;
};

const AUDIT_RUNS_TABLE = "audit_runs";
const AUDIT_FINDINGS_TABLE = "audit_findings";
const AUDIT_RUN_SELECT = "*, resource_types(name)";

export class AuditRepository {
    private static buildFindingRow(runId: string, finding: AuditFinding, position: number): AuditFindingRow {
        const findingRow: AuditFindingRow = {
            id: finding.id,
            run_id: runId,
            position,
            policy_id: finding.policyId,
            policy_title: finding.policyTitle,
            severity: finding.severity,
            resource_name: finding.resourceName,
            resource_type: finding.resourceType,
            resource_group: finding.resourceGroup,
            reason: finding.reason,
            explanation: finding.explanation,
            field_checked: finding.fieldChecked,
            rule_description: finding.ruleDescription,
            actual_json: finding.actualJson,
            expected_json: finding.expectedJson,
            fix_summary: finding.fixSummary,
            fix_command: finding.fixCommand,
            rego_file_path: finding.regoFilePath,
            rego_file_name: finding.regoFileName,
            rego_line_start: finding.regoLineStart,
            rego_line_end: finding.regoLineEnd,
            is_ai_judgment_call: finding.isAiJudgmentCall,
            ai_confidence_percent: finding.aiConfidencePercent ?? null,
            ai_note: finding.aiNote ?? null,
            ai_decision: finding.aiDecision,
        };

        return findingRow;
    }

    private static mapFindingRow(row: AuditFindingRow): AuditFinding {
        const finding: AuditFinding = {
            id: row.id,
            policyId: row.policy_id,
            policyTitle: row.policy_title,
            severity: row.severity,
            resourceName: row.resource_name,
            resourceType: row.resource_type,
            resourceGroup: row.resource_group,
            reason: row.reason,
            explanation: row.explanation,
            fieldChecked: row.field_checked,
            ruleDescription: row.rule_description,
            actualJson: row.actual_json,
            expectedJson: row.expected_json,
            fixSummary: row.fix_summary,
            fixCommand: row.fix_command,
            regoFilePath: row.rego_file_path,
            regoFileName: row.rego_file_name,
            regoLineStart: row.rego_line_start,
            regoLineEnd: row.rego_line_end,
            isAiJudgmentCall: row.is_ai_judgment_call,
            aiConfidencePercent: row.ai_confidence_percent ?? undefined,
            aiNote: row.ai_note ?? undefined,
            aiDecision: row.ai_decision,
        };

        return finding;
    }

    private static mapRunRow(row: AuditRunRow, findings: AuditFinding[]): AuditRunRecord {
        const evaluatedAt = new Date(row.evaluated_at);
        const resourceTypeName = row.resource_types ? row.resource_types.name : row.resource_type_id;
        const run: AuditRunRecord = {
            id: row.id,
            timestampLabel: formatRunTimestamp(evaluatedAt),
            evaluatedAt: evaluatedAt.toISOString(),
            resourceTypeId: row.resource_type_id,
            resourceTypeName,
            source: row.source,
            sourceLabel: row.source_label,
            policyCount: row.policy_count,
            totalChecks: row.total_checks,
            resourceCount: row.resource_count,
            resources: row.resource_summaries,
            findings,
            evaluationMs: Number(row.evaluation_ms),
        };

        return run;
    }

    private static async selectRunFindings(runId: string): Promise<AuditFinding[]> {
        const { data: rows, error } = await supabaseAdmin
            .from(AUDIT_FINDINGS_TABLE)
            .select("*")
            .eq("run_id", runId)
            .order("position");

        if (error) {
            throw new Error(`Could not load findings for audit run "${runId}": ${error.message}`);
        }

        const findingRows = rows as AuditFindingRow[];
        const findings = findingRows.map((row) => AuditRepository.mapFindingRow(row));

        return findings;
    }

    private static async buildRunFromRow(row: AuditRunRow): Promise<AuditRunRecord> {
        const findings = await AuditRepository.selectRunFindings(row.id);
        const run = AuditRepository.mapRunRow(row, findings);

        return run;
    }

    static async insertAuditRun(run: AuditRunRecord): Promise<void> {
        const { error: runError } = await supabaseAdmin.from(AUDIT_RUNS_TABLE).insert({
            id: run.id,
            evaluated_at: run.evaluatedAt,
            resource_type_id: run.resourceTypeId,
            source: run.source,
            source_label: run.sourceLabel,
            policy_count: run.policyCount,
            total_checks: run.totalChecks,
            resource_count: run.resourceCount,
            evaluation_ms: run.evaluationMs,
            resource_summaries: run.resources,
        });

        if (runError) {
            throw new Error(`Could not save audit run "${run.id}": ${runError.message}`);
        }

        const hasFindings = run.findings.length > 0;

        if (!hasFindings) {
            return;
        }

        const findingRows: AuditFindingRow[] = [];

        for (let index = 0; index < run.findings.length; index += 1) {
            const findingRow = AuditRepository.buildFindingRow(run.id, run.findings[index], index);

            findingRows.push(findingRow);
        }

        const { error: findingsError } = await supabaseAdmin.from(AUDIT_FINDINGS_TABLE).insert(findingRows);

        // A run without its findings would show as clean, so the half-saved run is removed.
        if (findingsError) {
            await supabaseAdmin.from(AUDIT_RUNS_TABLE).delete().eq("id", run.id);

            throw new Error(`Could not save findings for audit run "${run.id}": ${findingsError.message}`);
        }
    }

    static async findAuditRunById(runId: string): Promise<AuditRunRecord | null> {
        const { data: row, error } = await supabaseAdmin
            .from(AUDIT_RUNS_TABLE)
            .select(AUDIT_RUN_SELECT)
            .eq("id", runId)
            .maybeSingle();

        if (error) {
            throw new Error(`Could not load audit run "${runId}": ${error.message}`);
        }

        if (!row) {
            return null;
        }

        const run = await AuditRepository.buildRunFromRow(row as AuditRunRow);

        return run;
    }

    static async findLatestAuditRun(): Promise<AuditRunRecord | null> {
        const { data: row, error } = await supabaseAdmin
            .from(AUDIT_RUNS_TABLE)
            .select(AUDIT_RUN_SELECT)
            .order("evaluated_at", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) {
            throw new Error(`Could not load the latest audit run: ${error.message}`);
        }

        if (!row) {
            return null;
        }

        const run = await AuditRepository.buildRunFromRow(row as AuditRunRow);

        return run;
    }

    static async updateFindingDecision(runId: string, findingId: string, decision: AiDecision): Promise<void> {
        const { error } = await supabaseAdmin
            .from(AUDIT_FINDINGS_TABLE)
            .update({ ai_decision: decision })
            .eq("run_id", runId)
            .eq("id", findingId);

        if (error) {
            throw new Error(`Could not update finding "${findingId}": ${error.message}`);
        }
    }

    static async updateRunResourceSummaries(runId: string, resourceSummaries: AuditResourceSummary[]): Promise<void> {
        const { error } = await supabaseAdmin
            .from(AUDIT_RUNS_TABLE)
            .update({ resource_summaries: resourceSummaries })
            .eq("id", runId);

        if (error) {
            throw new Error(`Could not update resource summaries for audit run "${runId}": ${error.message}`);
        }
    }
}

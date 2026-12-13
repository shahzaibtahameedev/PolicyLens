import { HttpClient } from "@angular/common/http";
import { computed, inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { readApiFailure } from "./api-errors";
import { OPA_ENDPOINT_LABEL, POLICIES_URL, POLICY_SYNC_URL } from "./constants";
import { POLICY_COVERAGE_CARDS } from "./mock-data";
import type {
    ApiFailure,
    PoliciesListResponse,
    PolicyCoverageCard,
    PolicyFileRecord,
    PolicyMutationResponse,
    PolicySyncResult,
    RegoValidationError,
} from "./models";

export interface SavePolicyOutcome {
    savedFile: PolicyFileRecord | null;
    validationError: RegoValidationError | null;
    failureMessage: string | null;
}

@Injectable({ providedIn: "root" })
export class PolicyStoreService {
    private readonly http = inject(HttpClient);

    readonly policyFiles = signal<PolicyFileRecord[]>([]);
    readonly coverageCards = signal<PolicyCoverageCard[]>(POLICY_COVERAGE_CARDS);
    readonly opaEndpoint = signal<string>(OPA_ENDPOINT_LABEL);
    readonly isLoading = signal(false);
    readonly loadErrorMessage = signal<string>("");

    readonly totalRuleCount = computed(() => {
        const files = this.policyFiles();
        let total = 0;

        for (const file of files) {
            total += file.rules.length;
        }

        return total;
    });

    findById(fileId: string): PolicyFileRecord | undefined {
        const normalized = fileId.endsWith(".rego") ? fileId.slice(0, -".rego".length) : fileId;
        const files = this.policyFiles();
        const found = files.find((file) => file.id === normalized || file.fileName === fileId);

        return found;
    }

    async loadPolicies(): Promise<void> {
        this.isLoading.set(true);
        this.loadErrorMessage.set("");

        try {
            const response = await firstValueFrom(this.http.get<PoliciesListResponse>(POLICIES_URL));

            this.policyFiles.set(response.files);
            this.coverageCards.set(response.coverage);
            this.opaEndpoint.set(response.opaEndpoint);
            this.isLoading.set(false);
        } catch (error) {
            const failure = readApiFailure(error);

            this.isLoading.set(false);
            this.loadErrorMessage.set(failure.message);
        }
    }

    async createPolicy(resourceTypeId: string, code: string): Promise<SavePolicyOutcome> {
        try {
            const response = await firstValueFrom(
                this.http.post<PolicyMutationResponse>(POLICIES_URL, { resourceTypeId, code }),
            );

            await this.loadPolicies();

            return {
                savedFile: response.file,
                validationError: null,
                failureMessage: null,
            };
        } catch (error) {
            const failure = readApiFailure(error);
            const validationError = this.extractFirstCompileError(failure);

            return {
                savedFile: null,
                validationError,
                failureMessage: failure.message,
            };
        }
    }

    async savePolicy(policyId: string, code: string): Promise<SavePolicyOutcome> {
        try {
            const url = `${POLICIES_URL}/${policyId}`;
            const response = await firstValueFrom(this.http.put<PolicyMutationResponse>(url, { code }));

            await this.loadPolicies();

            return {
                savedFile: response.file,
                validationError: null,
                failureMessage: null,
            };
        } catch (error) {
            const failure = readApiFailure(error);
            const validationError = this.extractFirstCompileError(failure);

            return {
                savedFile: null,
                validationError,
                failureMessage: failure.message,
            };
        }
    }

    async syncPolicies(): Promise<PolicySyncResult> {
        const syncResult = await firstValueFrom(this.http.post<PolicySyncResult>(POLICY_SYNC_URL, {}));

        await this.loadPolicies();

        return syncResult;
    }

    private extractFirstCompileError(failure: ApiFailure): RegoValidationError | null {
        const firstError = failure.compileErrors[0];

        if (!firstError) {
            return null;
        }

        const line = firstError.location?.row ?? 1;
        const column = firstError.location?.col ?? 1;

        return {
            code: firstError.code,
            message: firstError.message,
            line,
            column,
        };
    }
}

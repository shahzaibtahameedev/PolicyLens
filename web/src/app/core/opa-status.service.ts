import { HttpClient } from "@angular/common/http";
import { DestroyRef, inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { HEALTH_POLL_INTERVAL_MS, HEALTH_URL, OPA_ENDPOINT_LABEL } from "./constants";
import type { HealthStatusResponse } from "./models";

@Injectable({ providedIn: "root" })
export class OpaStatusService {
    private readonly http = inject(HttpClient);
    private readonly destroyRef = inject(DestroyRef);

    readonly isConnected = signal(false);
    readonly opaEndpoint = signal(OPA_ENDPOINT_LABEL);

    constructor() {
        void this.refreshHealth();

        const intervalId = window.setInterval(() => {
            void this.refreshHealth();
        }, HEALTH_POLL_INTERVAL_MS);

        this.destroyRef.onDestroy(() => {
            window.clearInterval(intervalId);
        });
    }

    async refreshHealth(): Promise<void> {
        try {
            const response = await firstValueFrom(this.http.get<HealthStatusResponse>(HEALTH_URL));

            this.isConnected.set(response.isOpaReachable);
            this.opaEndpoint.set(response.opaEndpoint);
        } catch {
            this.isConnected.set(false);
        }
    }

    retryConnection(): void {
        void this.refreshHealth();
    }
}

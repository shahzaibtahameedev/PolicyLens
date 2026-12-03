import type { AuditFinding, AuditRunRecord } from "./types.js";

export interface PdfExportOptions {
    includeAiJudgmentCalls: boolean;
    includeRecommendedFixes: boolean;
}

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN_LEFT = 48;
const LINE_HEIGHT = 15;
const MAX_LINES_PER_PAGE = 46;

function escapePdfText(text: string): string {
    const asciiSafe = text.replace(/[^\x20-\x7E]/g, "-");

    return asciiSafe.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars: number): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let currentLine = "";

    for (const word of words) {
        const candidate = currentLine ? `${currentLine} ${word}` : word;

        if (candidate.length > maxChars && currentLine) {
            lines.push(currentLine);
            currentLine = word;
        } else {
            currentLine = candidate;
        }
    }

    if (currentLine) {
        lines.push(currentLine);
    }

    return lines;
}

function buildReportLines(run: AuditRunRecord, options: PdfExportOptions): { text: string; bold: boolean }[] {
    const lines: { text: string; bold: boolean }[] = [];
    const activeFindings = run.findings.filter((finding) => {
        if (finding.aiDecision === "accepted") {
            return false;
        }

        if (!options.includeAiJudgmentCalls && finding.isAiJudgmentCall) {
            return false;
        }

        return true;
    });

    const compliantCount = run.resources.filter((resource) => resource.isCompliant).length;
    const highCount = activeFindings.filter((finding) => finding.severity === "High").length;
    const mediumCount = activeFindings.filter((finding) => finding.severity === "Medium").length;
    const lowCount = activeFindings.filter((finding) => finding.severity === "Low").length;

    lines.push({ text: `PolicyLens Compliance Audit Report - ${run.resourceTypeName}`, bold: true });
    lines.push({ text: `Run: ${run.timestampLabel} | Source: ${run.sourceLabel} | Policies: ${run.policyCount}`, bold: false });
    lines.push({
        text: `Summary: ${compliantCount} of ${run.resourceCount} compliant | High: ${highCount} | Medium: ${mediumCount} | Low: ${lowCount}`,
        bold: true,
    });
    lines.push({ text: "", bold: false });
    lines.push({ text: "Resources Audited", bold: true });

    for (const resource of run.resources) {
        const verdict = resource.isCompliant ? "Compliant" : "Non-compliant";

        lines.push({
            text: `  ${resource.name} - ${verdict} (High: ${resource.high}, Medium: ${resource.medium}, Low: ${resource.low})`,
            bold: false,
        });
    }

    lines.push({ text: "", bold: false });
    lines.push({ text: `Findings (${activeFindings.length})`, bold: true });

    const appendFinding = (finding: AuditFinding): void => {
        const aiTag = finding.isAiJudgmentCall ? ` [AI ${finding.aiConfidencePercent ?? 0}%]` : "";
        const header = `[${finding.severity}] Policy ${finding.policyId}: ${finding.policyTitle}${aiTag}`;

        for (const wrapped of wrapText(header, 86)) {
            lines.push({ text: wrapped, bold: true });
        }

        for (const wrapped of wrapText(`  Resource: ${finding.resourceName} (${finding.resourceGroup}) - ${finding.reason}`, 86)) {
            lines.push({ text: wrapped, bold: false });
        }

        if (options.includeRecommendedFixes) {
            for (const wrapped of wrapText(`  Fix: ${finding.fixCommand}`, 86)) {
                lines.push({ text: wrapped, bold: false });
            }
        }

        lines.push({ text: "", bold: false });
    };

    for (const finding of activeFindings) {
        appendFinding(finding);
    }

    return lines;
}

export function buildAuditPdfBuffer(run: AuditRunRecord, options: PdfExportOptions): Buffer {
    const reportLines = buildReportLines(run, options);
    const pages: { text: string; bold: boolean }[][] = [];

    for (let index = 0; index < reportLines.length; index += MAX_LINES_PER_PAGE) {
        pages.push(reportLines.slice(index, index + MAX_LINES_PER_PAGE));
    }

    if (pages.length === 0) {
        pages.push([{ text: "PolicyLens Compliance Audit Report - No findings", bold: true }]);
    }

    const objects: string[] = [];
    const fontRegularId = 3;
    const fontBoldId = 4;
    const firstPageId = 5;
    const pageIds: number[] = [];

    for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
        const pageObjId = firstPageId + pageIndex * 2;
        const contentObjId = pageObjId + 1;

        pageIds.push(pageObjId);

        const streamCommands: string[] = ["BT"];
        let cursorY = PAGE_HEIGHT - 54;

        for (const line of pages[pageIndex]) {
            const fontKey = line.bold ? "/F2" : "/F1";
            const fontSize = line.bold ? 10 : 9.5;
            const escaped = escapePdfText(line.text);

            streamCommands.push(`${fontKey} ${fontSize} Tf`);
            streamCommands.push(`1 0 0 1 ${MARGIN_LEFT} ${cursorY} Tm`);
            streamCommands.push(`(${escaped}) Tj`);
            cursorY -= LINE_HEIGHT;
        }

        streamCommands.push(`1 0 0 1 ${MARGIN_LEFT} 28 Tm`);
        streamCommands.push(`/F1 8 Tf`);
        streamCommands.push(`(PolicyLens Audit Report - Page ${pageIndex + 1} of ${pages.length}) Tj`);
        streamCommands.push("ET");

        const streamBody = streamCommands.join("\n");

        objects[pageObjId] =
            `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
            `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
        objects[contentObjId] =
            `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "utf8")} >>\nstream\n${streamBody}\nendstream\nendobj\n`;
    }

    const kidsRefs = pageIds.map((id) => `${id} 0 R`).join(" ");

    objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
    objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageIds.length} >>\nendobj\n`;
    objects[fontRegularId] = `${fontRegularId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;
    objects[fontBoldId] = `${fontBoldId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`;

    let pdfText = "%PDF-1.4\n";
    const offsets: number[] = [];

    for (let id = 1; id < objects.length; id += 1) {
        offsets[id] = Buffer.byteLength(pdfText, "utf8");
        pdfText += objects[id];
    }

    const xrefOffset = Buffer.byteLength(pdfText, "utf8");

    pdfText += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;

    for (let id = 1; id < objects.length; id += 1) {
        const padded = String(offsets[id]).padStart(10, "0");

        pdfText += `${padded} 00000 n \n`;
    }

    pdfText += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return Buffer.from(pdfText, "utf8");
}

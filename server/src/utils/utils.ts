import { SAFE_ID_PATTERN } from "./constants.js";

export function formatShortDate(date: Date): string {
    const formattedDate = date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });

    return formattedDate;
}

export function formatRunTimestamp(date: Date): string {
    const datePart = formatShortDate(date);
    const timePart = date.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    });

    return `${datePart} ${timePart}`;
}

export function isSafeId(candidateId: string): boolean {
    const isSafe = SAFE_ID_PATTERN.test(candidateId);

    return isSafe;
}

export function wrapText(text: string, maxChars: number): string[] {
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

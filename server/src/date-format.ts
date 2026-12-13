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

import React from "react";
import { CheckCircle2, Clock, AlertCircle, Loader2, ListOrdered } from "lucide-react";

export default function StatusBadge({ isProcessed, status, queuePosition = null }) {
    if (isProcessed) {
        return (
            <span className="status-badge processed">
                <CheckCircle2 size={15} strokeWidth={2.3} />
                Processed
            </span>
        );
    }

    if (status === "processing") {
        return (
            <span className="status-badge processing">
                <Loader2 size={14} className="spin" />
                Processing
            </span>
        );
    }

    if (status === "queued") {
        return (
            <span className="status-badge queued">
                <ListOrdered size={14} strokeWidth={2.2} />
                {queuePosition ? `Queued #${queuePosition}` : "Queued"}
            </span>
        );
    }

    if (status === "failed") {
        return (
            <span className="status-badge failed">
                <AlertCircle size={15} strokeWidth={2.2} />
                Not Processed (Failed)
            </span>
        );
    }

    return (
        <span className="status-badge unprocessed">
            <Clock size={14} strokeWidth={2.2} />
            Not Processed
        </span>
    );
}

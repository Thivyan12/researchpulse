import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ExternalLink, ImageOff } from "lucide-react";

const TRACKING_URL_PATTERN =
    /(\/open\b|\/wf\/open|\/track\b|tracking|pixel|beacon|1x1|spacer|list-manage\.com\/track|mailchimp.*open|beehiiv.*open)/i;

function isSafeHttpUrl(url) {
    if (typeof url !== "string") return false;
    try {
        const parsed = new URL(url.trim());
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

function isSafeLinkUrl(url) {
    if (typeof url !== "string") return false;
    try {
        const parsed = new URL(url.trim());
        return (
            parsed.protocol === "http:" ||
            parsed.protocol === "https:" ||
            parsed.protocol === "mailto:"
        );
    } catch {
        return false;
    }
}

function isTrackingPixelUrl(url) {
    if (!isSafeHttpUrl(url)) return true;
    return TRACKING_URL_PATTERN.test(url);
}

function formatReadableUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        const host = parsed.hostname.replace(/^www\./, "");
        const cleanPath = parsed.pathname && parsed.pathname !== "/"
            ? parsed.pathname.slice(0, 32)
            : "";
        const suffix = parsed.pathname && parsed.pathname.length > 32 ? "…" : "";
        return `${host}${cleanPath}${suffix}`;
    } catch {
        return rawUrl.length > 52 ? `${rawUrl.slice(0, 49)}…` : rawUrl;
    }
}

/**
 * Pure presentation preprocessor: converts common newsletter plain-text image
 * and formatting conventions into clean Markdown without altering stored data.
 */
function preprocessNewsletterMarkdown(rawContent) {
    if (!rawContent || typeof rawContent !== "string") return "";

    let text = rawContent
        // Normalize CRLF and strip invisible email preview spacer characters
        .replace(/\r\n?/g, "\n")
        .replace(/[\u200b\u200c\u200d\ufeff\u034f\u00ad]+/g, "");

    // Convert "View image: (https://...) [Optional Alt]" into standard Markdown image
    text = text.replace(
        /View image:\s*\((https?:\/\/[^\s)]+)\)(?:\s*\[([^\]]*)\])?/gi,
        (_, url, alt) => {
            if (isTrackingPixelUrl(url)) return "";
            const safeAlt = (alt || "Newsletter illustration")
                .replace(/[\[\]]/g, "")
                .trim();
            return `\n\n![${safeAlt}](${url})\n\n`;
        }
    );

    // Convert "Follow image link: (https://...)" into a clean subtle link
    text = text.replace(
        /Follow image link:\s*\((https?:\/\/[^\s)]+)\)/gi,
        (_, url) => {
            if (isTrackingPixelUrl(url)) return "";
            return `[Open image link](${url})`;
        }
    );

    // Convert standalone "Caption: ..." lines into subtle italic captions
    text = text.replace(/^Caption:\s*(.+)$/gim, (_, caption) => {
        const trimmed = caption.trim();
        if (!trimmed) return "";
        return `*${trimmed}*`;
    });

    // Convert common email separator lines ("-----", "_____", "=====") to Markdown rules
    text = text.replace(/^[ \t]*[-_=]{6,}[ \t]*$/gm, "\n---\n");

    // Collapse excessive blank lines while keeping clean paragraph breaks
    text = text.replace(/\n{3,}/g, "\n\n").trim();

    return text;
}

function SafeNewsletterImage({ src, alt }) {
    const [status, setStatus] = useState("loading"); // "loading" | "loaded" | "hidden" | "error"

    if (!src || !isSafeHttpUrl(src) || isTrackingPixelUrl(src) || status === "hidden") {
        return null;
    }

    if (status === "error") {
        return (
            <div className="nl-image-fallback">
                <ImageOff size={15} />
                <span>{alt || "Image unavailable"}</span>
            </div>
        );
    }

    return (
        <figure className="nl-figure">
            <img
                src={src}
                alt={alt || "Newsletter image"}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="nl-image"
                onLoad={(e) => {
                    const { naturalWidth, naturalHeight } = e.currentTarget;
                    // Hide tracking pixels or tiny decorative 1x1/icon spacers
                    if (naturalWidth <= 28 || naturalHeight <= 28) {
                        setStatus("hidden");
                    } else {
                        setStatus("loaded");
                    }
                }}
                onError={() => setStatus("error")}
            />
            {alt &&
                alt !== "Newsletter illustration" &&
                alt !== "Newsletter image" &&
                status === "loaded" && (
                    <figcaption className="nl-figcaption">{alt}</figcaption>
                )}
        </figure>
    );
}

export default function NewsletterContentRenderer({ content }) {
    const processedMarkdown = useMemo(
        () => preprocessNewsletterMarkdown(content),
        [content]
    );

    if (!processedMarkdown) {
        return (
            <p style={{ color: "#64748b", fontSize: "0.92rem" }}>
                No content available for this newsletter.
            </p>
        );
    }

    return (
        <div className="nl-prose">
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                    a({ href, children }) {
                        if (!href || !isSafeLinkUrl(href)) {
                            return <span>{children}</span>;
                        }

                        // Shorten raw bare URLs so long tracking links don't break reading flow
                        const childText =
                            typeof children === "string"
                                ? children
                                : Array.isArray(children) &&
                                    children.length === 1 &&
                                    typeof children[0] === "string"
                                  ? children[0]
                                  : null;

                        const isBareUrl =
                            childText &&
                            /^https?:\/\//i.test(childText.trim()) &&
                            childText.trim().length > 48;

                        return (
                            <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="nl-link"
                                title={href}
                            >
                                <span>{isBareUrl ? formatReadableUrl(childText.trim()) : children}</span>
                                <ExternalLink size={12} className="nl-link-icon" />
                            </a>
                        );
                    },
                    img({ src, alt }) {
                        return <SafeNewsletterImage src={src} alt={alt} />;
                    }
                }}
            >
                {processedMarkdown}
            </ReactMarkdown>
        </div>
    );
}

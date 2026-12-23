import React from "react";

function normalizeAssistantText(raw: string): string {
  // Repair awkward breaks right after em-dash or before rupee symbol
  return (raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/([—–-])\s*\n\s*(₹)/g, "$1 $2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function renderInline(text: string): React.ReactNode[] {
  // Tokenize **bold**, *italic*, `code`, and ₹prices cleanly without raw markdown characters
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|₹\s*\d+(?:,\d+)*)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-white">
          {renderInline(token.slice(2, -2))}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={key++} className="italic text-stone-200">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code key={key++} className="px-1.5 py-0.5 rounded bg-white/10 text-orange-300 font-mono text-[12px]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("₹")) {
      parts.push(
        <span
          key={key++}
          className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-orange-500/15 text-orange-300 font-semibold tabular-nums"
        >
          {token.replace(/\s+/, "")}
        </span>,
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function MarkdownText({ content }: { content: string }) {
  const clean = normalizeAssistantText(content);
  if (!clean) return null;

  const lines = clean.split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];
  let blockKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0].ordered;
    const Tag = isOrdered ? "ol" : "ul";
    blocks.push(
      <Tag
        key={blockKey++}
        className={`space-y-1.5 my-1.5 ${isOrdered ? "list-decimal pl-5" : "space-y-1.5"}`}
      >
        {listItems.map((item, idx) => (
          <li key={idx} className={isOrdered ? "text-stone-200 pl-0.5" : "flex items-start gap-2 text-stone-200"}>
            {!isOrdered && <span className="mt-2 w-1.5 h-1.5 rounded-full bg-orange-400 shrink-0" />}
            <span className="leading-relaxed">{renderInline(item.text)}</span>
          </li>
        ))}
      </Tag>,
    );
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushList();
      blocks.push(
        <p key={blockKey++} className="text-sm font-bold text-white pt-1">
          {renderInline(headingMatch[2])}
        </p>,
      );
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      if (listItems.length > 0 && listItems[0].ordered) flushList();
      listItems.push({ ordered: false, text: bulletMatch[1] });
      continue;
    }

    const orderedMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (orderedMatch) {
      if (listItems.length > 0 && !listItems[0].ordered) flushList();
      listItems.push({ ordered: true, text: orderedMatch[1] });
      continue;
    }

    flushList();
    blocks.push(
      <p key={blockKey++} className="text-[13.5px] leading-relaxed text-stone-200">
        {renderInline(trimmed)}
      </p>,
    );
  }
  flushList();

  return <div className="space-y-1.5">{blocks}</div>;
}

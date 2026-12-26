import { useState } from "react";
import { Check, Copy, Terminal, X } from "lucide-react";
import { API_BASE_URL } from "../api";

interface McpModalProps {
  token: string;
  onClose: () => void;
}

export function McpModal({ token, onClose }: McpModalProps) {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = API_BASE_URL || window.location.origin;
  const mcpUrl = `${origin}/mcp`;

  const clientConfig = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  );

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
      <div className="glass-panel rounded-3xl shadow-2xl border border-white/10 max-w-xl w-full p-6 text-stone-100">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-sky-400" />
            <h2 className="text-lg font-bold text-white">Connect Any AI Assistant via MCP</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-stone-400">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-xs text-stone-400 mb-4">
          Use Streamable HTTP with your per-user Bearer token in Claude Desktop, Cursor, or MCP Inspector.
        </p>

        <div className="space-y-3">
          <div>
            <div className="flex justify-between items-center mb-1">
              <span className="text-xs font-semibold text-stone-300">Streamable HTTP Endpoint</span>
              <button
                onClick={() => copyText("url", mcpUrl)}
                className="inline-flex items-center gap-1 text-xs text-orange-400 hover:underline"
              >
                {copied === "url" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === "url" ? "Copied" : "Copy URL"}
              </button>
            </div>
            <div className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 font-mono text-xs text-stone-200 break-all">
              {mcpUrl}
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <span className="text-xs font-semibold text-stone-300">Your Bearer Token</span>
              <button
                onClick={() => copyText("tok", token)}
                className="inline-flex items-center gap-1 text-xs text-orange-400 hover:underline"
              >
                {copied === "tok" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === "tok" ? "Copied" : "Copy Token"}
              </button>
            </div>
            <div className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 font-mono text-[11px] text-stone-300 truncate">
              {token}
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <span className="text-xs font-semibold text-stone-300">MCP Client Config (Cursor / Claude / Inspector)</span>
              <button
                onClick={() => copyText("cfg", clientConfig)}
                className="inline-flex items-center gap-1 text-xs text-orange-400 hover:underline"
              >
                {copied === "cfg" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === "cfg" ? "Copied" : "Copy JSON"}
              </button>
            </div>
            <pre className="p-3 rounded-xl bg-black/60 border border-white/10 text-stone-200 font-mono text-[11px] overflow-x-auto max-h-48">
              {clientConfig}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

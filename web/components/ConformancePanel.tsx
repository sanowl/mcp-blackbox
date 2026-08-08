'use client';

import type { ConformanceReport } from '../lib/api';
import { formatDateTime } from '../lib/format';

const RULE_LABELS: Record<string, string> = {
  type: 'wrong type',
  required: 'missing',
  additionalProperties: 'undeclared',
  enum: 'not allowed',
  const: 'wrong value',
  minimum: 'too small',
  maximum: 'too large',
  length: 'wrong length',
  items: 'wrong item count',
  pattern: 'bad format',
  combinator: 'no matching branch',
};

export default function ConformancePanel({
  report,
  onOpenTrace,
  onInspectTool,
}: {
  report: ConformanceReport | null;
  onOpenTrace: (traceId: string) => void;
  onInspectTool: (toolName: string) => void;
}) {
  if (!report) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
        loading…
      </p>
    );
  }

  if (!report.toolsAvailable) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
        no tool contract captured yet — proxy a <span className="font-mono">tools/list</span> call and every
        subsequent <span className="font-mono">tools/call</span> gets checked against it
      </p>
    );
  }

  const clean = report.callsWithProblem === 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-md border border-border px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-wide text-muted">calls checked</div>
          <div className="mt-1 font-mono text-lg text-gray-100">{report.callsChecked}</div>
        </div>
        <div className="rounded-md border border-border px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-wide text-muted">violating</div>
          <div className={`mt-1 font-mono text-lg ${clean ? 'text-gray-100' : 'text-error'}`}>
            {report.callsWithProblem}
          </div>
        </div>
        <div className="rounded-md border border-border px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-wide text-muted">undeclared tools</div>
          <div className={`mt-1 font-mono text-lg ${report.undeclaredTools.length ? 'text-error' : 'text-gray-100'}`}>
            {report.undeclaredTools.length}
          </div>
        </div>
        <div className="rounded-md border border-border px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-wide text-muted">never called</div>
          <div className={`mt-1 font-mono text-lg ${report.uncalledTools.length ? 'text-pinned' : 'text-gray-100'}`}>
            {report.uncalledTools.length}
          </div>
        </div>
      </div>

      {report.undeclaredTools.length > 0 && (
        <div className="rounded-md border border-error/40 bg-error/5 px-4 py-3">
          <p className="text-sm text-gray-100">Called but never advertised</p>
          <p className="mt-1 text-xs text-muted">
            the client called these, but the server&apos;s <span className="font-mono">tools/list</span> does not
            declare them
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {report.undeclaredTools.map((name) => (
              <button
                key={name}
                onClick={() => onInspectTool(name)}
                className="rounded bg-error/15 px-2 py-0.5 font-mono text-[11px] text-error hover:bg-error/25"
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      )}

      {clean && report.callsChecked > 0 && (
        <p className="rounded-md border border-border px-4 py-3 text-sm text-ok">
          every recorded call matched the advertised schema
        </p>
      )}

      {report.findings.length > 0 && (
        <div className="space-y-2">
          {report.findings.map((finding, index) => (
            <div key={`${finding.traceId}-${finding.direction}-${index}`} className="rounded-md border border-border px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-surface-hover px-1.5 py-0.5 font-mono text-[10px] uppercase text-gray-300">
                  {finding.direction}
                </span>
                <span className="font-mono text-xs text-gray-100">{finding.toolName}</span>
                <button
                  onClick={() => onOpenTrace(finding.traceId)}
                  className="ml-auto shrink-0 text-xs text-muted hover:text-gray-200"
                >
                  open call
                </button>
              </div>

              <div className="mt-2 space-y-1">
                {finding.violations.map((violation, position) => (
                  <div key={`${violation.path}-${position}`} className="flex flex-wrap items-baseline gap-2">
                    <span className="rounded bg-error/10 px-1.5 py-0.5 font-mono text-[10px] text-error">
                      {RULE_LABELS[violation.rule] ?? violation.rule}
                    </span>
                    <span className="font-mono text-[11px] text-gray-200">{violation.path}</span>
                    <span className="text-[11px] text-muted">{violation.detail}</span>
                  </div>
                ))}
              </div>

              <div className="mt-2 font-mono text-[10px] text-muted">{formatDateTime(finding.timestamp)}</div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-md border border-border">
        <div className="border-b border-border px-3 py-2 font-mono text-[10px] uppercase tracking-wide text-muted">
          per tool
        </div>
        <table className="w-full text-left text-xs">
          <tbody className="font-mono text-gray-300">
            {report.tools.map((tool) => (
              <tr key={tool.name} className="border-t border-border first:border-t-0">
                <td className="px-3 py-1.5">
                  <button onClick={() => onInspectTool(tool.name)} className="text-gray-100 hover:underline">
                    {tool.name}
                  </button>
                  {!tool.hasInputSchema && (
                    <span className="ml-2 rounded bg-surface-hover px-1.5 py-0.5 text-[10px] text-pinned">
                      no input schema
                    </span>
                  )}
                  {tool.hasOutputSchema && (
                    <span className="ml-2 rounded bg-surface-hover px-1.5 py-0.5 text-[10px] text-muted">
                      output schema
                    </span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-right">{tool.calls} calls</td>
                <td
                  className={`px-3 py-1.5 text-right ${tool.callsWithProblem > 0 ? 'text-error' : 'text-muted'}`}
                >
                  {tool.callsWithProblem > 0 ? `${tool.callsWithProblem} violating` : tool.calls === 0 ? 'never called' : 'clean'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

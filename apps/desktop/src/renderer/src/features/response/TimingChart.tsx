import type { Timing } from "@dispatch/shared";
import { formatMs } from "../../lib/format";
import styles from "./TimingChart.module.css";

const PHASES: { key: keyof Omit<Timing, "total">; label: string }[] = [
  { key: "dns", label: "DNS lookup" },
  { key: "tcp", label: "TCP connect" },
  { key: "tls", label: "TLS handshake" },
  { key: "ttfb", label: "Waiting (TTFB)" },
  { key: "download", label: "Content download" },
];

/** A waterfall of the timing phases, drawn with CSS only. */
export function TimingChart({
  timing,
  redirects,
}: {
  timing: Timing;
  redirects: number;
}): JSX.Element {
  const sum = PHASES.reduce((n, p) => n + timing[p.key], 0);
  const scale = Math.max(timing.total, sum, 0.001);
  let offset = Math.max(0, timing.total - sum); // redirect hops come first

  return (
    <div className={styles.chart}>
      <table className={styles.table} aria-label="Timing breakdown">
        <tbody>
          {redirects > 0 && (
            <tr>
              <th scope="row">Redirects ({redirects})</th>
              <td className={styles.track}>
                <span
                  className={`${styles.bar} ${styles.redirect}`}
                  style={{ left: 0, width: `${(offset / scale) * 100}%` }}
                />
              </td>
              <td className={styles.value}>{formatMs(offset)}</td>
            </tr>
          )}
          {PHASES.map((p) => {
            const left = (offset / scale) * 100;
            const width = (timing[p.key] / scale) * 100;
            offset += timing[p.key];
            return (
              <tr key={p.key}>
                <th scope="row">{p.label}</th>
                <td className={styles.track}>
                  <span
                    className={`${styles.bar} ${styles[p.key]}`}
                    style={{ left: `${left}%`, width: `max(${width}%, 2px)` }}
                  />
                </td>
                <td className={styles.value} data-testid={`timing-${p.key}`}>
                  {formatMs(timing[p.key])}
                </td>
              </tr>
            );
          })}
          <tr className={styles.total}>
            <th scope="row">Total</th>
            <td />
            <td className={styles.value} data-testid="timing-total">
              {formatMs(timing.total)}
            </td>
          </tr>
        </tbody>
      </table>
      {redirects > 0 && (
        <p className={styles.note}>
          Phases describe the final request after redirects; the total covers the whole chain.
        </p>
      )}
    </div>
  );
}

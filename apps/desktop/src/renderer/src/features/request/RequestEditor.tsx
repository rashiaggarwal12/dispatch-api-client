import { useState } from "react";
import type { Tab } from "../../../../common/schemas";
import { KeyValueTable } from "../../components/KeyValueTable";
import { SubTabs, type SubTab } from "../../components/SubTabs";
import { useVariableContext } from "../../lib/variables";
import { useTabsStore } from "../../store/useTabsStore";
import { AssertionsEditor } from "./AssertionsEditor";
import { CapturesEditor } from "./CapturesEditor";
import { AuthEditor } from "./AuthEditor";
import { BodyEditor } from "./BodyEditor";
import { SettingsEditor } from "./SettingsEditor";
import styles from "./RequestEditor.module.css";

type Section = "params" | "headers" | "body" | "auth" | "assertions" | "captures" | "settings";

/** A WebSocket handshake has no body, and its messages have no assertions or captures. */
const WS_SECTIONS: ReadonlySet<Section> = new Set(["params", "headers", "auth", "settings"]);

export function RequestEditor({ tab }: { tab: Tab }): JSX.Element {
  const [chosen, setSection] = useState<Section>("params");
  const { updateDraft, setParams } = useTabsStore.getState();
  const d = tab.draft;
  const isWs = d.protocol === "websocket";
  const section: Section = isWs && !WS_SECTIONS.has(chosen) ? "params" : chosen;
  const variables = useVariableContext(tab.itemId);
  const count = (rows: { enabled: boolean; key: string }[]): number =>
    rows.filter((r) => r.enabled && r.key !== "").length;

  return (
    <div className={styles.editor}>
      <SubTabs<Section>
        label="Request sections"
        value={section}
        onChange={setSection}
        tabs={(
          [
            { id: "params", label: "Params", badge: count(d.params) },
            { id: "headers", label: "Headers", badge: count(d.headers) },
            { id: "body", label: "Body", ...(d.body.type !== "none" ? { badge: "•" } : {}) },
            { id: "auth", label: "Auth", ...(d.auth.type !== "none" ? { badge: "•" } : {}) },
            {
              id: "assertions",
              label: "Assertions",
              badge: d.assertions.filter((a) => a.enabled).length,
            },
            {
              id: "captures",
              label: "Capture",
              badge: d.captures.filter((c) => c.enabled).length,
            },
            { id: "settings", label: "Settings" },
          ] satisfies SubTab<Section>[]
        ).filter((t) => !isWs || WS_SECTIONS.has(t.id))}
      />
      <div className={styles.panel} role="tabpanel">
        {section === "params" && (
          <KeyValueTable
            label="Query params"
            rows={d.params}
            variables={variables}
            onChange={(rows) => setParams(tab.id, rows)}
          />
        )}
        {section === "headers" && (
          <KeyValueTable
            label="Headers"
            rows={d.headers}
            variables={variables}
            onChange={(rows) =>
              updateDraft(tab.id, (draft) => {
                draft.headers = rows;
              })
            }
          />
        )}
        {section === "body" && <BodyEditor tab={tab} />}
        {section === "auth" && <AuthEditor tab={tab} />}
        {section === "assertions" && <AssertionsEditor tab={tab} />}
        {section === "captures" && <CapturesEditor tab={tab} />}
        {section === "settings" && <SettingsEditor tab={tab} />}
      </div>
    </div>
  );
}

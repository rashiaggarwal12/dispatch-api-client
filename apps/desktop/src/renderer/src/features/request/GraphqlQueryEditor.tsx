import { useEffect, useMemo, useState } from "react";
import { graphql } from "cm6-graphql";
import { buildClientSchema, type GraphQLSchema, type IntrospectionQuery } from "graphql";
import { newId } from "@dispatch/shared";
import type { GraphqlSchemaResult, Tab } from "../../../../common/schemas";
import { CodeEditor } from "../../components/CodeEditor";
import { errorMessage } from "../../lib/errors";
import btn from "../../components/Button.module.css";
import styles from "./BodyEditor.module.css";

type SchemaState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "ready"; schema: GraphQLSchema; fetchedAt: string }
  | { status: "error"; message: string };

function toState(res: GraphqlSchemaResult): SchemaState {
  if (!res.ok) return { status: "error", message: res.message };
  try {
    const schema = buildClientSchema(res.introspection as IntrospectionQuery);
    return { status: "ready", schema, fetchedAt: res.fetchedAt };
  } catch (err) {
    return { status: "error", message: `The schema could not be read: ${errorMessage(err)}` };
  }
}

type Props = { tab: Tab; query: string; onChange: (query: string) => void };

/** The GraphQL query editor, with autocomplete and validation once a schema is fetched. */
export function GraphqlQueryEditor({ tab, query, onChange }: Props): JSX.Element {
  const url = tab.draft.url;
  const [state, setState] = useState<SchemaState>({ status: "none" });

  // Use the schema cached for this URL, if there is one.
  useEffect(() => {
    let live = true;
    if (url.trim() === "") return;
    window.api.http
      .cachedSchema(url)
      .then((res) => {
        if (live) setState(res ? toState(res) : { status: "none" });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [url]);

  const fetchSchema = async (): Promise<void> => {
    setState({ status: "loading" });
    try {
      const res = await window.api.http.fetchSchema({
        executionId: newId(),
        request: tab.draft,
        itemId: tab.itemId,
      });
      setState(toState(res));
    } catch (err) {
      setState({ status: "error", message: errorMessage(err) });
    }
  };

  const schema = state.status === "ready" ? state.schema : undefined;
  const extensions = useMemo(() => graphql(schema), [schema]);

  return (
    <div className={styles.pane}>
      <span className={styles.paneLabel}>
        Query
        <span className={styles.schemaTools}>
          <span role="status" className={styles.schemaStatus} data-status={state.status}>
            {state.status === "ready" &&
              `Schema from ${new Date(state.fetchedAt).toLocaleString()}`}
            {state.status === "loading" && "Fetching schema…"}
            {state.status === "error" && state.message}
          </span>
          <button
            type="button"
            className={`${btn.button} ${btn.small}`}
            disabled={url.trim() === "" || state.status === "loading"}
            onClick={() => void fetchSchema()}
          >
            {state.status === "ready" ? "Refresh schema" : "Fetch schema"}
          </button>
        </span>
      </span>
      <div className={styles.editor}>
        <CodeEditor
          label="GraphQL query"
          value={query}
          placeholder="query { … }"
          extensions={extensions}
          onChange={onChange}
        />
      </div>
    </div>
  );
}

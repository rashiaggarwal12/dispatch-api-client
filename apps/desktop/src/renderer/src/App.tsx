import { useEffect, useState } from "react";
import { RequestBar } from "./features/request/RequestBar";
import { ResponsePane } from "./features/response/ResponsePane";
import styles from "./App.module.css";

export function App(): JSX.Element {
  const [version, setVersion] = useState("");
  useEffect(() => {
    window.api.app
      .info()
      .then((info) => setVersion(info.version))
      .catch(() => setVersion(""));
  }, []);

  return (
    <div className={styles.app}>
      <header className={styles.header}>Dispatch</header>
      <main className={styles.main}>
        <div>
          <RequestBar />
        </div>
        <ResponsePane />
      </main>
      <footer className={styles.statusbar}>{version && `v${version}`}</footer>
    </div>
  );
}

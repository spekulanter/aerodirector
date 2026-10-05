import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { commands, type ShellInfo } from "./bindings";
import "./style.css";

function App() {
  const [info, setInfo] = useState<ShellInfo>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    void commands.shellInfo().then(setInfo).catch(() => setError("Unable to reach the desktop host."));
  }, []);
  return (
    <main>
      <span className="eyebrow">AI DRONE VIDEO STUDIO</span>
      <h1>AeroDirector</h1>
      <p className="intro">Your footage. Your direction.</p>
      <section aria-live="polite">
        <h2>Windows shell · SP-01</h2>
        {info ? <><p>Version {info.version}</p><p className="status">{info.coreStatus}</p></> : <p>{error ?? "Connecting to the desktop host…"}</p>}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

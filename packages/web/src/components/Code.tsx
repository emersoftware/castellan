import { useRef, useState } from "react";
import { track } from "../analytics";

/** Text to copy: a command, a configuration or a prompt. Analytics receives its title only. */
export function Code({ title, children }: { title: string; children: string }) {
  const code = useRef<HTMLElement>(null);
  const [status, setStatus] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(children); setStatus("Copied"); track("setup_command_copied", { command: title }); }
    catch {
      if (code.current) {
        const range = document.createRange(); range.selectNodeContents(code.current);
        const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
      }
      setStatus("Selected — copy manually");
    }
  };
  return <div className="manual-code">
    <div className="manual-code-head"><span>{title}</span><button onClick={() => void copy()} aria-label={`Copy ${title}`}>Copy</button><span role="status">{status}</span></div>
    <pre tabIndex={0} aria-label={title}><code ref={code}>{children}</code></pre>
  </div>;
}

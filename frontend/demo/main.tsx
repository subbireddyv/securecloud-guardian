import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "../src/App";
import "../src/styles/base.css";
import "../src/styles/beams.css";
import "../src/styles/home.css";
import "../src/styles/files.css";
import "../src/styles/account.css";
import "../src/styles/motion.css";
import { startDemo } from "./demo";
import "./demo.css";
import { DemoBar } from "./DemoBar";

const element = document.getElementById("root");
if (!element) throw new Error("The page has no root element");
const root = createRoot(element);

startDemo().then(
  () => {
    root.render(
      <StrictMode>
        <App />
        <DemoBar />
      </StrictMode>,
    );
  },
  () => {
    root.render(
      <main className="demo-failed">
        <h1>The demo could not start</h1>
        <p>It needs a current browser with WebAssembly and Web Cryptography. Reload the page to try again.</p>
      </main>,
    );
  },
);

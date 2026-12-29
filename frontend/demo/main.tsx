import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "../src/App";
import "../src/styles/base.css";
import "../src/styles/beams.css";
import "../src/styles/home.css";
import "../src/styles/files.css";
import "../src/styles/account.css";
import "../src/styles/motion.css";
import { OtherTabError, startDemo } from "./demo";
import "./demo.css";

const element = document.getElementById("root");
if (!element) throw new Error("The page has no root element");
const root = createRoot(element);

startDemo().then(
  () => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  },
  (error: unknown) => {
    const isOpenElsewhere = error instanceof OtherTabError;
    root.render(
      <main className="demo-failed">
        <h1>{isOpenElsewhere ? "The demo is open in another tab" : "The demo could not start"}</h1>
        <p>
          {isOpenElsewhere
            ? "It works in one tab at a time. Close the other tab, then reload this page."
            : "It needs a current browser that may store data for this page. A private window can block that. Reload the page to try again."}
        </p>
      </main>,
    );
  },
);

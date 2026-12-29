import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles/base.css";
import "./styles/beams.css";
import "./styles/home.css";
import "./styles/files.css";
import "./styles/account.css";
import "./styles/motion.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

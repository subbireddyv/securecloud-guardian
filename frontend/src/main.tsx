import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { StatusPage } from "./pages/StatusPage";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element");

createRoot(root).render(
  <StrictMode>
    <StatusPage />
  </StrictMode>,
);

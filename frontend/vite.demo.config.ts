import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** These files of the website are left out, and the demo's own files take their place. */
const REPLACED: Record<string, string> = {
  "src/router.ts": "demo/replace/router.ts",
  "src/health.ts": "demo/replace/health.ts",
  "src/crypto/masterKey.ts": "demo/replace/masterKey.ts",
  "src/components/Link.tsx": "demo/replace/Link.tsx",
  "src/components/AuthCard.tsx": "demo/replace/AuthCard.tsx",
  "src/components/NodeList.tsx": "demo/replace/NodeList.tsx",
  "src/components/ChangePasswordForm.tsx": "demo/replace/accountForms.tsx",
  "src/components/ContactForm.tsx": "demo/replace/accountForms.tsx",
  "src/components/DeleteAccount.tsx": "demo/replace/accountForms.tsx",
  "src/components/NameForm.tsx": "demo/replace/accountForms.tsx",
  "src/components/RecoveryCodeForm.tsx": "demo/replace/accountForms.tsx",
};

const SAMPLE_LABEL = '<span className="demo-label">Sample data</span>';

/** Small differences in the text and the file limit. */
const CHANGED: Record<string, [from: string, to: string][]> = {
  "src/crypto/fileFormat.ts": [["MAX_UPLOAD_SIZE = 400 * 1024 * 1024", "MAX_UPLOAD_SIZE = 5 * 1024 * 1024"]],
  // All sites of one GitHub account share this storage.
  "src/theme.ts": [['KEY = "theme"', 'KEY = "securecloud-guardian-demo-theme"']],
  "src/pages/HomePage.tsx": [
    ['import { useRef } from "react";', 'import { useRef } from "react";\nimport { DemoNote } from "../../demo/DemoNote";'],
    ["<footer>", "<footer>\n<DemoNote />"],
  ],
  "src/pages/AccountPage.tsx": [
    [
      "You, the admins and the person who runs the server can read these details. Other users\n            see only your user ID.",
      "In this demo, only you can read these details, and only after the login. In the real app, the admins and the person who runs the server can read them too.",
    ],
  ],
  "src/pages/SignUpPage.tsx": [
    ["You and an admin can see them, other users cannot.", "In this demo, only you can see them."],
  ],
  "src/pages/UsersPage.tsx": [
    [
      '{user.id === session.userId && <span className="quiet"> (you)</span>}',
      `{user.id === session.userId && <span className="quiet"> (you)</span>}{user.isSample && ${SAMPLE_LABEL}}`,
    ],
  ],
  "src/pages/WarningsPage.tsx": [
    ["Activity warnings</h1>", `Activity warnings ${SAMPLE_LABEL}</h1>`],
    [
      "Simple fixed rules look for",
      "The warnings in this demo are made-up samples, and no check runs here. In the real app, simple fixed rules look for",
    ],
  ],
};

/** The website itself is not touched. The build stops if one of the changes no longer fits. */
function demoVersion(): Plugin {
  const unused = new Set([...Object.keys(REPLACED), ...Object.keys(CHANGED)]);
  let project = "";
  const nameOf = (id: string) => (id.startsWith(project) ? id.slice(project.length) : id);
  return {
    name: "demo-version",
    enforce: "pre",
    configResolved({ root }) {
      project = root.replace(/demo$/, "");
    },
    async resolveId(source, importer, options) {
      // The demo's own files may still use a part of the file that they replace.
      if (!importer || nameOf(importer).startsWith("demo/")) return null;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      const replacement = found && REPLACED[nameOf(found.id)];
      if (!replacement) return null;
      unused.delete(nameOf(found.id));
      return project + replacement;
    },
    transform(code, id) {
      const name = nameOf(id);
      const changes = CHANGED[name];
      if (!changes) return null;
      let changed = code;
      for (const [from, to] of changes) {
        if (changed.split(from).length !== 2) throw new Error(`${name} has changed. Update vite.demo.config.ts.`);
        changed = changed.replace(from, () => to);
      }
      unused.delete(name);
      return { code: changed, map: null };
    },
    buildEnd(error) {
      if (!error && unused.size) throw new Error(`Not used in the demo: ${[...unused].join(", ")}`);
    },
  };
}

export default defineConfig({
  root: "demo",
  base: "/securecloud-guardian/",
  publicDir: "../public",
  plugins: [demoVersion(), react()],
  build: {
    outDir: "../dist-demo",
    emptyOutDir: true,
    // The Content-Security-Policy does not allow data: URLs.
    assetsInlineLimit: 0,
    // The licences of all packages in the demo, for the people who receive a copy.
    license: { fileName: "licences.txt" },
  },
});

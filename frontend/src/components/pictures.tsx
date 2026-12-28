export function PageIcon() {
  return (
    <svg className="page-icon" viewBox="0 0 116 148" aria-hidden="true">
      <path className="page-paper" d="M0 0h78l38 38v110H0z" />
      <path className="page-fold" d="M78 0v38h38z" />
      <path className="page-text" d="M20 62h76M20 84h76M20 106h48" />
    </svg>
  );
}

export function PadlockIcon() {
  return (
    <svg className="padlock-icon" viewBox="0 0 68 90" aria-hidden="true">
      <path className="padlock-shackle" d="M14 40V26a20 20 0 0 1 40 0v14" />
      <rect className="padlock-body" y="40" width="68" height="50" rx="10" />
      <circle className="padlock-hole" cx="34" cy="62" r="6" />
      <path className="padlock-slot" d="M34 64v12" />
    </svg>
  );
}

export function BrowserPicture() {
  return (
    <svg className="feature-picture" viewBox="0 0 360 170" aria-hidden="true">
      <g className="picture-rings">
        <circle cx="180" cy="86" r="66" />
        <circle cx="180" cy="86" r="100" />
        <circle cx="180" cy="86" r="136" />
      </g>
      <path className="picture-shackle" d="M162 80V66a18 18 0 0 1 36 0v14" />
      <rect className="padlock-body" x="150" y="80" width="60" height="44" rx="9" />
      <circle className="fill-cyan" cx="246" cy="86" r="6" />
      <circle className="fill-cyan" cx="110" cy="15" r="6" />
      <circle className="fill-sky" cx="58" cy="146" r="6" />
    </svg>
  );
}

export function ThreePiecesPicture() {
  return (
    <svg className="feature-picture" viewBox="0 0 360 170" aria-hidden="true">
      <rect className="fill-blue" x="36" y="46" width="48" height="82" rx="10" />
      <rect className="picture-gone" x="96" y="46" width="48" height="82" rx="10" />
      <rect className="fill-sky" x="156" y="46" width="48" height="82" rx="10" />
      <rect className="picture-gone" x="216" y="46" width="48" height="82" rx="10" />
      <rect className="fill-cyan" x="276" y="46" width="48" height="82" rx="10" />
    </svg>
  );
}

export function SharePicture() {
  return (
    <svg className="feature-picture" viewBox="0 0 360 170" aria-hidden="true">
      <path className="picture-link" d="M122 86h116" />
      <circle className="fill-blue" cx="90" cy="86" r="36" />
      <circle className="picture-receiver" cx="270" cy="86" r="36" />
      <g className="picture-person">
        <circle cx="90" cy="76" r="11" />
        <path d="M69 106a21 17 0 0 1 42 0z" />
      </g>
      <g className="picture-person is-receiver">
        <circle cx="270" cy="76" r="11" />
        <path d="M249 106a21 17 0 0 1 42 0z" />
      </g>
      <circle className="picture-badge" cx="180" cy="86" r="20" />
      <path className="picture-check" d="M171 86l7 7 12-14" />
    </svg>
  );
}

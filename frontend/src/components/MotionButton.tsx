import { useEffect, useState } from "react";

import { PauseIcon, PlayIcon } from "./icons";

/** Stops everything that moves on its own on this page. */
export function MotionButton() {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (paused) root.dataset["motion"] = "paused";
    return () => {
      delete root.dataset["motion"];
    };
  }, [paused]);

  return (
    <button
      type="button"
      className="icon-button motion-button"
      onClick={() => {
        setPaused(!paused);
      }}
    >
      {paused ? <PlayIcon /> : <PauseIcon />}
      <span className="visually-hidden">{paused ? "Play the animation" : "Pause the animation"}</span>
    </button>
  );
}

import { useEffect, useRef, useState, type RefObject } from "react";

const COUNT_MS = 600;

export const wantsMotion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Moves from the last number to the new one. Without motion, it is the new one at once. */
export function useCountUp(target: number): number {
  const [shown, setShown] = useState(wantsMotion() ? 0 : target);
  const current = useRef(shown);

  useEffect(() => {
    const from = current.current;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const part = wantsMotion() ? Math.min(1, Math.max(0, (now - start) / COUNT_MS)) : 1;
      // Fast first, then slower.
      current.current = part === 1 ? target : Math.round(from + (target - from) * (1 - (1 - part) ** 3));
      setShown(current.current);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [target]);

  return shown;
}

/**
 * Lets the sections appear when they are scrolled into view. They are hidden only by this
 * script, so nothing is missing if it does not run.
 */
export function useReveal(container: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!container.current || !wantsMotion()) return;
    const sections = [...container.current.querySelectorAll(".reveal")];
    const below = sections.filter((section) => section.getBoundingClientRect().top > innerHeight);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          target.classList.remove("is-hidden");
          observer.unobserve(target);
        }
      },
      { rootMargin: "0px 0px -10%" },
    );
    for (const section of below) {
      section.classList.add("is-hidden");
      observer.observe(section);
    }
    return () => {
      observer.disconnect();
      for (const section of below) section.classList.remove("is-hidden");
    };
  }, [container]);
}

import { CheckIcon, CrossIcon, WarningIcon } from "./icons";

const LOOKS = { good: CheckIcon, warning: WarningIcon, bad: CrossIcon };

/** A state as an icon and a word, so nobody has to rely on the color. */
export function StateLabel({ look, text }: { look: keyof typeof LOOKS; text: string }) {
  const Icon = LOOKS[look];
  return (
    <span className={`pieces is-${look}`}>
      <Icon /> {text}
    </span>
  );
}

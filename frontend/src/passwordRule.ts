// The rule for new passwords. It runs only here, because the server never sees a password.

export const MIN_PASSWORD_LENGTH = 12;

/** Parts of the most common passwords, without numbers and symbols. The longest come first. */
const COMMON = [
  "qwertyuiop", "administrator", "changeme", "computer", "football", "baseball", "superman",
  "princess", "sunshine", "starwars", "whatever", "trustno", "asdfghjkl", "abcdefgh", "password",
  "passwort", "passcode", "iloveyou", "letmein", "welcome", "monkey", "dragon", "master",
  "shadow", "michael", "jordan", "hunter", "batman", "pokemon", "charlie", "freedom", "secret",
  "summer", "winter", "spring", "autumn", "google", "default", "zxcvbnm", "abcdef", "qwerty",
  "azerty", "asdfgh", "zxcvbn", "qazwsx", "access", "hello", "admin", "login", "guest", "root",
  "test", "user", "pass", "love", "demo", "cloud", "abcd", "abc", "asdf", "qwer", "zxcv", "qaz", "wsx",
].sort((a, b) => b.length - a.length);

const LOOKALIKES: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i",
};

/** What is left of a password when common words and repeated letters are taken out. */
function lettersLeft(text: string): { left: number; removed: boolean } {
  const letters = text.replace(/[^\p{L}]/gu, "");
  let rest = letters.replace(/(\p{L})\1{2,}/gu, "");
  for (const word of COMMON) rest = rest.replaceAll(word, "");
  return { left: rest.length, removed: rest !== letters };
}

/** "Password123!" and "P@ssw0rd2024!" are common words with a few typical changes. */
function isEasyToGuess(password: string): boolean {
  const lower = password.toLowerCase();
  const plain = lower.replace(/[013457@$!]/g, (character) => LOOKALIKES[character] ?? character);
  return [lower, plain].some((text) => {
    const { left, removed } = lettersLeft(text);
    return removed && left < 4;
  });
}

interface Rule {
  id: string;
  text: string;
  isMet: (password: string, username: string) => boolean;
}

export const PASSWORD_RULES: Rule[] = [
  {
    id: "length",
    text: `At least ${String(MIN_PASSWORD_LENGTH)} characters`,
    isMet: (password) => [...password].length >= MIN_PASSWORD_LENGTH,
  },
  { id: "upper", text: "An uppercase letter", isMet: (password) => /\p{Lu}/u.test(password) },
  { id: "lower", text: "A lowercase letter", isMet: (password) => /\p{Ll}/u.test(password) },
  { id: "number", text: "A number", isMet: (password) => /\p{Nd}/u.test(password) },
  {
    id: "special",
    text: "A special character, such as ! or #",
    isMet: (password) => /[^\p{L}\p{N}\s]/u.test(password),
  },
  {
    id: "common",
    text: "Not a common password",
    isMet: (password) => password !== "" && !isEasyToGuess(password),
  },
  {
    id: "username",
    text: "Does not contain your user ID",
    isMet: (password, username) => {
      const name = username.trim().toLowerCase();
      return password !== "" && (name === "" || !password.toLowerCase().includes(name));
    },
  },
];

export function isGoodPassword(password: string, username: string): boolean {
  return PASSWORD_RULES.every(({ isMet }) => isMet(password, username));
}

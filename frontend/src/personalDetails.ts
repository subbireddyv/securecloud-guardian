// The same rules as in the backend, so a person sees a mistake before sending the form.

const EMAIL = /^[!-?A-~]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const PHONE = /^\+[1-9][0-9]{7,14}$/;
const USERNAME = /^[a-z0-9._-]{3,32}$/;
const HIDDEN = /[\p{C}\p{Zl}\p{Zp}]/u;
const MAX_EMAIL = 254;
const MAX_NAME = 60;

/** Each function returns the form that is saved, or undefined if the text is not allowed. */
export function cleanUsername(text: string): string | undefined {
  const username = text.trim().toLowerCase();
  return USERNAME.test(username) ? username : undefined;
}

export function cleanEmail(text: string): string | undefined {
  const email = text.trim().toLowerCase();
  return email.length <= MAX_EMAIL && EMAIL.test(email) ? email : undefined;
}

export function cleanPhone(text: string): string | undefined {
  const phone = text.trim().replace(/[ ().-]/g, "");
  return PHONE.test(phone) ? phone : undefined;
}

export function cleanPersonName(text: string): string | undefined {
  const name = text.normalize("NFC").trim().replace(/ +/g, " ");
  const isGood = [...name].length <= MAX_NAME && /\p{L}/u.test(name) && !HIDDEN.test(name);
  return isGood ? name : undefined;
}

export const PROBLEMS = {
  firstName: "Enter your first name, with up to 60 characters.",
  lastName: "Enter your last name, with up to 60 characters.",
  phone: "Enter the number with + and the country code, such as +1 202 555 0123.",
  email: "Enter a full email address, such as maya@example.com.",
  username: "Use 3 to 32 characters: letters a to z, numbers, dot, dash and underscore.",
  repeated: "The two passwords are not the same.",
};

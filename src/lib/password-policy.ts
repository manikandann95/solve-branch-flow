export const MIN_PASSWORD_LENGTH = 8;
export const PASSWORD_HISTORY_LIMIT = 3;

const passwordCategories = [
  /\p{Lu}/u,
  /\p{Ll}/u,
  /\p{Nd}/u,
  /[^\p{L}\p{N}]/u,
];

export function getPasswordPolicyError(password: string): string | null {
  if (Array.from(password).length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }

  const categoryCount = passwordCategories.filter((category) => category.test(password)).length;
  if (categoryCount < 3) {
    return "Include at least three of these: uppercase letters, lowercase letters, digits, and special characters.";
  }

  return null;
}
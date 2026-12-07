import { getPasswordPolicyError, PASSWORD_HISTORY_LIMIT } from "./password-policy";
import {
  createPasswordHistoryEntry,
  passwordMatchesHistoryEntry,
} from "./password-history.server";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function runPasswordPolicyTests() {
  assert(getPasswordPolicyError("Abcdefg1") === null, "An 8-character password should meet the minimum length.");
  assert(getPasswordPolicyError("Abcde1!") !== null, "A 7-character password should be rejected.");

  assert(getPasswordPolicyError("Abcdefg1") === null, "Uppercase, lowercase, and digits should satisfy three categories.");
  assert(getPasswordPolicyError("abcdefgh") !== null, "A password with only lowercase letters should be rejected.");

  assert(PASSWORD_HISTORY_LIMIT === 3, "Exactly the previous three passwords should be checked.");
  const previousPasswords = ["North!2A", "River!3B", "Cloud!4C"];
  const history = await Promise.all(
    previousPasswords.map((password) => createPasswordHistoryEntry(password, 1_000)),
  );
  for (const previousPassword of previousPasswords) {
    const matchesHistory = await Promise.all(
      history.map((entry) => passwordMatchesHistoryEntry(previousPassword, entry)),
    );
    assert(matchesHistory.includes(true), "A password from the previous three should not be reusable.");
  }

  const unusedPasswordMatches = await Promise.all(
    history.map((entry) => passwordMatchesHistoryEntry("Fresh!5Z", entry)),
  );
  assert(!unusedPasswordMatches.includes(true), "A password outside the previous three should not match history.");

  let invalidHistoryRejected = false;
  try {
    await passwordMatchesHistoryEntry("Fresh!5Z", {
      password_hash: "invalid",
      salt: "invalid",
      iterations: 600_000,
    });
  } catch {
    invalidHistoryRejected = true;
  }
  assert(invalidHistoryRejected, "Invalid history must not be treated as a non-match.");
}

await runPasswordPolicyTests();
console.info("Password policy checks passed.");
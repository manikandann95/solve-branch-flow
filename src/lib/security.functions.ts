import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createPasswordHistoryEntry, passwordMatchesHistoryEntry } from "@/lib/password-history.server";
import { getPasswordPolicyError, PASSWORD_HISTORY_LIMIT } from "@/lib/password-policy";
import type { Database } from "@/integrations/supabase/types";

export const SECURITY_QUESTIONS = [
  "What was the name of your first pet?",
  "What city were you born in?",
  "What was your childhood nickname?",
  "What is the name of your favorite teacher?",
  "What was the make of your first car?",
  "What is your mother's maiden name?",
] as const;

function hashAnswer(answer: string): string {
  return createHash("sha256").update(answer.trim().toLowerCase()).digest("hex");
}

function createAuthFetch(apiKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    if (apiKey.startsWith("sb_") && headers.get("Authorization") === `Bearer ${apiKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", apiKey);
    return fetch(input, { ...init, headers });
  };
}

// Public: fetch the security question for an email (never the answer).
export const getSecurityQuestion = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ email: z.string().email().max(255) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("security_question")
      .eq("email", data.email.trim().toLowerCase())
      .maybeSingle();
    if (!profile?.security_question) {
      return { question: null };
    }
    return { question: profile.security_question };
  });

// Public: verify the answer and set a new password.
export const resetPasswordWithSecurityAnswer = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z
      .object({
        email: z.string().email().max(255),
        answer: z.string().min(1).max(200),
        newPassword: z.string().min(6).max(128),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const email = data.email.trim().toLowerCase();
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id, security_answer_hash")
      .eq("email", email)
      .maybeSingle();
    if (!profile?.security_answer_hash) {
      throw new Error("No security question is set for this account.");
    }
    if (profile.security_answer_hash !== hashAnswer(data.answer)) {
      throw new Error("Security answer is incorrect.");
    }
    const { error } = await supabaseAdmin.auth.admin.updateUserById(profile.id, {
      password: data.newPassword,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Authenticated: set or change your own security question.
export const setSecurityQuestion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        question: z.string().min(5).max(200),
        answer: z.string().min(2).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({
        security_question: data.question.trim(),
        security_answer_hash: hashAnswer(data.answer),
      })
      .eq("id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Authenticated: check whether the current user has a security question set.
export const hasSecurityQuestion = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("profiles")
      .select("security_question")
      .eq("id", context.userId)
      .maybeSingle();
    return { question: data?.security_question ?? null };
  });

export const changeOwnPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        currentPassword: z.string().min(1).max(128),
        newPassword: z.string().min(1).max(128),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const policyError = getPasswordPolicyError(data.newPassword);
    if (policyError) throw new Error(policyError);
    if (data.currentPassword === data.newPassword) {
      throw new Error("Choose a password different from your current password.");
    }

    const { data: authData, error: authError } = await context.supabase.auth.getUser();
    const user = authData.user;
    if (authError || !user || user.id !== context.userId || !user.email) {
      throw new Error("Please sign in again before changing your password.");
    }

    const supabaseUrl = process.env["SUPABASE_URL"];
    const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!supabaseUrl || !publishableKey) {
      throw new Error("Password changes are temporarily unavailable.");
    }

    const authClient = createClient<Database>(supabaseUrl, publishableKey, {
      global: { fetch: createAuthFetch(publishableKey) },
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data: verification, error: verificationError } = await authClient.auth.signInWithPassword({
      email: user.email,
      password: data.currentPassword,
    });
    if (verificationError || verification.user?.id !== user.id) {
      throw new Error("The current password is incorrect.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: history, error: historyError } = await supabaseAdmin
      .from("password_history")
      .select("password_hash, salt, iterations")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(PASSWORD_HISTORY_LIMIT);

    if (historyError || !history) {
      throw new Error("Password history is unavailable. Please try again.");
    }

    for (const entry of history) {
      let matchesHistory: boolean;
      try {
        matchesHistory = await passwordMatchesHistoryEntry(data.newPassword, entry);
      } catch {
        throw new Error("Password history is unavailable. Please try again.");
      }
      if (matchesHistory) {
        throw new Error("You cannot reuse any of your previous three passwords.");
      }
    }

    const previousPasswordHash = await createPasswordHistoryEntry(data.currentPassword);
    const { data: insertedHistory, error: insertError } = await supabaseAdmin
      .from("password_history")
      .insert({ user_id: user.id, ...previousPasswordHash })
      .select("id")
      .single();

    if (insertError || !insertedHistory) {
      throw new Error("Password history could not be updated. Please try again.");
    }

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      password: data.newPassword,
    });
    if (updateError) {
      const { error: rollbackError } = await supabaseAdmin
        .from("password_history")
        .delete()
        .eq("user_id", user.id)
        .eq("id", insertedHistory.id);
      if (rollbackError) console.error("Could not remove an unused password-history entry.");
      throw new Error("Password could not be updated. Please try again.");
    }

    const { data: staleHistory, error: cleanupReadError } = await supabaseAdmin
      .from("password_history")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(PASSWORD_HISTORY_LIMIT, 9_999);

    if (cleanupReadError) {
      console.error("Could not read expired password-history entries.");
    } else if (staleHistory.length > 0) {
      const { error: cleanupError } = await supabaseAdmin
        .from("password_history")
        .delete()
        .eq("user_id", user.id)
        .in("id", staleHistory.map((entry) => entry.id));
      if (cleanupError) console.error("Could not remove expired password-history entries.");
    }

    return { ok: true };
  });

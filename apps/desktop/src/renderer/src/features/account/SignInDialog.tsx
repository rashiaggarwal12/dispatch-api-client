import { useState } from "react";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { useAuthStore } from "../../store/useAuthStore";
import btn from "../../components/Button.module.css";

type Mode = "sign-in" | "sign-up" | "code";

type Props = { onClose: () => void };

/** Sign in with email and password, create an account, or sign in with an emailed code. */
export function SignInDialog({ onClose }: Props): JSX.Element {
  const pendingInvite = useAuthStore((s) => s.cloud.pendingInvite);
  const [mode, setMode] = useState<Mode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = (): Promise<void> =>
    run(async () => {
      if (!email.trim()) throw new Error("Enter your email.");
      if (mode === "sign-in") {
        if (!password) throw new Error("Enter your password.");
        useAuthStore.getState().apply(await window.api.auth.signIn(email, password));
        onClose();
      } else if (mode === "sign-up") {
        if (password.length < 8) throw new Error("Use at least 8 characters for the password.");
        const { needsConfirmation } = await window.api.auth.signUp(email, password);
        if (needsConfirmation) {
          setInfo("Check your inbox and open the confirmation link, then sign in here.");
          setMode("sign-in");
        } else {
          await useAuthStore.getState().load();
          onClose();
        }
      } else if (!codeSent) {
        await window.api.auth.sendCode(email);
        setCodeSent(true);
        setInfo("We emailed you a sign-in code.");
      } else {
        useAuthStore.getState().apply(await window.api.auth.verifyCode(email, code));
        onClose();
      }
    });

  const label =
    mode === "sign-in"
      ? "Sign in"
      : mode === "sign-up"
        ? "Create account"
        : codeSent
          ? "Verify code"
          : "Email me a code";

  return (
    <Modal
      title={mode === "sign-up" ? "Create a Dispatch account" : "Sign in to Dispatch"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn.button} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="sign-in-form"
            className={`${btn.button} ${btn.primary}`}
            disabled={busy}
          >
            {busy ? "Please wait…" : label}
          </button>
        </>
      }
    >
      <form
        id="sign-in-form"
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>
          {pendingInvite
            ? "Sign in to join the workspace you were invited to."
            : "Signing in syncs your team workspaces. Personal collections stay on this device."}
        </p>
        <label className={btn.field}>
          Email
          <input
            className={btn.input}
            type="email"
            autoComplete="email"
            autoFocus
            value={email}
            maxLength={320}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {mode !== "code" && (
          <label className={btn.field}>
            Password
            <input
              className={btn.input}
              type="password"
              autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
              value={password}
              maxLength={200}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {mode === "code" && codeSent && (
          <label className={btn.field}>
            Code from the email
            <input
              className={btn.input}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              maxLength={10}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )}
        {info && (
          <div role="status" style={{ fontSize: 12 }}>
            {info}
          </div>
        )}
        {error && (
          <div role="alert" className={btn.error}>
            {error}
          </div>
        )}
        <div style={{ display: "flex", gap: 12, fontSize: 12 }}>
          {mode !== "sign-in" && (
            <button type="button" className={btn.link} onClick={() => setMode("sign-in")}>
              Sign in with a password
            </button>
          )}
          {mode !== "sign-up" && (
            <button type="button" className={btn.link} onClick={() => setMode("sign-up")}>
              Create an account
            </button>
          )}
          {mode !== "code" && (
            <button
              type="button"
              className={btn.link}
              onClick={() => {
                setMode("code");
                setCodeSent(false);
              }}
            >
              Email me a code instead
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

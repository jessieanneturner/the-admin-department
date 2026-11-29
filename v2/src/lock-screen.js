/**
 * T.A.D. V2 first-run vault setup and lock screen.
 *
 * This is the browser/passphrase gate used by the current web shell.
 * It does not claim Android biometric integration; that requires the native
 * Capacitor/Android Keystore layer and is a separate release gate.
 */
import { createIndexedDbStorage } from "./storage.js";
import { createVaultManager } from "./vault.js";

const IDLE_LOCK_MS = 60_000;

export async function mountVaultLock({ onUnlocked = () => {} } = {}) {
  const storage = createIndexedDbStorage();
  const vault = createVaultManager({ storage });
  let recoveryKey = null;
  let idleTimer = null;
  let unlocked = false;

  const style = document.createElement("style");
  style.textContent = `
    #tad-vault-gate{position:fixed;inset:0;z-index:10000;display:grid;place-items:center;padding:22px;background:#f6f3ec;color:#302d28;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
    #tad-vault-gate[hidden]{display:none}
    #tad-vault-gate *{box-sizing:border-box}
    .tad-gate-card{width:min(100%,440px);background:#fffefa;border:1px solid #e4ded2;border-radius:18px;padding:clamp(24px,6vw,38px);box-shadow:0 18px 60px #302d2818}
    .tad-gate-mark{width:31px;height:38px;border:1.5px solid #263f33;border-radius:4px;margin-bottom:22px;position:relative}
    .tad-gate-mark:before{content:"";position:absolute;left:7px;top:7px;bottom:7px;border-left:1px solid #263f33}
    .tad-gate-eyebrow{font-size:10px;letter-spacing:.17em;text-transform:uppercase;color:#77736a}
    .tad-gate-card h1{font:400 31px Georgia,serif;color:#263f33;margin:9px 0}
    .tad-gate-copy{font-size:13px;line-height:1.65;color:#77736a;margin:0 0 23px}
    .tad-gate-card label{display:block;font-size:11px;color:#49382d;margin:14px 0 7px}
    .tad-gate-card input{width:100%;border:1px solid #d9d2c6;border-radius:9px;background:#fffefa;padding:13px 12px;font:14px inherit;color:#302d28}
    .tad-gate-card input:focus{outline:2px solid #a5ad99;outline-offset:1px}
    .tad-gate-actions{display:grid;gap:9px;margin-top:20px}
    .tad-gate-primary,.tad-gate-secondary{border-radius:999px;padding:12px 16px;font:12px inherit;cursor:pointer}
    .tad-gate-primary{background:#263f33;color:white;border:1px solid #263f33}
    .tad-gate-secondary{background:transparent;color:#49382d;border:1px solid #e4ded2}
    .tad-gate-error{min-height:18px;color:#9a4f42;font-size:12px;line-height:1.5;margin-top:12px}
    .tad-recovery{display:block;overflow-wrap:anywhere;background:#f0ece3;border:1px dashed #b9ad9c;border-radius:9px;padding:14px;font:12px ui-monospace,monospace;line-height:1.7;user-select:all}
    .tad-gate-warning{font-size:11px;line-height:1.55;color:#725c4c;background:#f6f1e8;border-radius:9px;padding:12px;margin-top:14px}
    .tad-gate-check{display:flex!important;gap:9px;align-items:flex-start;font-size:11px!important;line-height:1.5;color:#49382d}
    .tad-gate-check input{width:auto;margin:2px 0 0}
    #tad-lock-control{border:1px solid var(--line);background:transparent;color:var(--ink);border-radius:999px;padding:9px 13px;font-size:11px}
    @media(max-width:520px){.tad-gate-card h1{font-size:28px}}
  `;
  document.head.append(style);

  const gate = document.createElement("div");
  gate.id = "tad-vault-gate";
  gate.setAttribute("role", "dialog");
  gate.setAttribute("aria-modal", "true");
  gate.setAttribute("aria-labelledby", "tad-gate-title");
  document.body.append(gate);

  const lockButton = document.createElement("button");
  lockButton.id = "tad-lock-control";
  lockButton.type = "button";
  lockButton.textContent = "Lock";
  lockButton.setAttribute("aria-label", "Lock T.A.D.");
  document.querySelector(".top-actions")?.prepend(lockButton);
  lockButton.addEventListener("click", () => lock("T.A.D. is locked. Enter your passphrase to continue."));

  function setError(message = "") {
    const node = gate.querySelector("[data-error]");
    if (node) node.textContent = message;
  }

  function showForm(title, copy, fields, buttonText, handler, secondary) {
    gate.innerHTML = `
      <section class="tad-gate-card">
        <div class="tad-gate-mark" aria-hidden="true"></div>
        <div class="tad-gate-eyebrow">The Admin Department · Private space</div>
        <h1 id="tad-gate-title">${title}</h1>
        <p class="tad-gate-copy">${copy}</p>
        <form data-gate-form novalidate>
          ${fields}
          <div class="tad-gate-actions">
            <button class="tad-gate-primary" type="submit">${buttonText}</button>
            ${secondary ? '<button class="tad-gate-secondary" type="button" data-secondary>' + secondary.label + '</button>' : ""}
          </div>
          <div class="tad-gate-error" data-error role="alert" aria-live="polite"></div>
        </form>
      </section>`;
    gate.querySelector("[data-gate-form]").addEventListener("submit", async event => {
      event.preventDefault();
      setError("");
      const submit = gate.querySelector('button[type="submit"]');
      submit.disabled = true;
      try { await handler(new FormData(event.currentTarget)); }
      catch (error) { setError(error?.message || "Something went wrong. Please try again."); }
      finally { if (submit.isConnected) submit.disabled = false; }
    });
    if (secondary) gate.querySelector("[data-secondary]").addEventListener("click", secondary.action);
    gate.querySelector("input")?.focus();
  }

  function showSetup() {
    showForm(
      "Create your private space.",
      "Choose a unique passphrase of at least 12 characters. It protects the encryption key for your private information. It is not the same as a four-digit PIN.",
      '<label for="tad-new-pass">Passphrase</label><input id="tad-new-pass" name="passphrase" type="password" autocomplete="new-password" minlength="12" required><label for="tad-confirm-pass">Confirm passphrase</label><input id="tad-confirm-pass" name="confirm" type="password" autocomplete="new-password" minlength="12" required>',
      "Create my private space",
      async form => {
        const pass = String(form.get("passphrase") || "");
        if (pass !== form.get("confirm")) throw new Error("Those passphrases do not match.");
        const created = await vault.initialise(pass);
        recoveryKey = created.recoveryKey;
        vault.lock();
        showRecovery();
      }
    );
  }

  function showRecovery() {
    gate.innerHTML = `
      <section class="tad-gate-card">
        <div class="tad-gate-mark" aria-hidden="true"></div>
        <div class="tad-gate-eyebrow">One-time recovery setup</div>
        <h1 id="tad-gate-title">Keep your recovery key safe.</h1>
        <p class="tad-gate-copy">This separate key can recover your encrypted vault if you cannot use your passphrase. Write it down or store it somewhere secure and offline. It will not be shown again.</p>
        <div class="tad-recovery" data-recovery></div>
        <div class="tad-gate-warning">Do not email this key to yourself or store it in the same place as an encrypted backup. Anyone with this key can unlock your vault.</div>
        <form data-recovery-form>
          <label class="tad-gate-check"><input type="checkbox" name="confirmed" required><span>I have safely recorded this recovery key somewhere separate.</span></label>
          <div class="tad-gate-actions"><button class="tad-gate-primary" type="submit">Continue to unlock</button></div>
          <div class="tad-gate-error" data-error role="alert"></div>
        </form>
      </section>`;
    gate.querySelector("[data-recovery]").textContent = recoveryKey || "";
    gate.querySelector("[data-recovery-form]").addEventListener("submit", event => {
      event.preventDefault();
      if (!event.currentTarget.elements.confirmed.checked) return;
      recoveryKey = null;
      showUnlock();
    });
  }

  function showUnlock(message = "Your private space is locked. Your information stays encrypted until you unlock it.") {
    showForm(
      "Welcome back.",
      message,
      '<label for="tad-passphrase">Passphrase</label><input id="tad-passphrase" name="passphrase" type="password" autocomplete="current-password" required>',
      "Unlock T.A.D.",
      async form => {
        await vault.unlock(String(form.get("passphrase") || ""));
        enterApp();
      },
      { label: "Use recovery key", action: showRecoveryUnlock }
    );
  }

  function showRecoveryUnlock() {
    showForm(
      "Use your recovery key.",
      "Enter the separate recovery key you recorded during setup. Keep it private.",
      '<label for="tad-recovery-key">Recovery key</label><input id="tad-recovery-key" name="recoveryKey" type="password" autocomplete="off" required>',
      "Unlock with recovery key",
      async form => {
        await vault.unlockWithRecoveryKey(String(form.get("recoveryKey") || "").trim());
        enterApp();
      },
      { label: "Back to passphrase", action: () => showUnlock() }
    );
  }

  function enterApp() {
    unlocked = true;
    gate.hidden = true;
    lockButton.disabled = false;
    onUnlocked();
    resetIdleTimer();
  }

  function lock(message = "T.A.D. is locked. Enter your passphrase to continue.") {
    if (!unlocked && !gate.hidden) return;
    unlocked = false;
    vault.lock();
    clearTimeout(idleTimer);
    gate.hidden = false;
    lockButton.disabled = true;
    showUnlock(message);
  }

  function resetIdleTimer() {
    if (!unlocked) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => lock("T.A.D. locked after one minute of inactivity."), IDLE_LOCK_MS);
  }

  ["pointerdown", "keydown", "touchstart", "scroll"].forEach(type => {
    document.addEventListener(type, resetIdleTimer, { passive: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && unlocked) lock("T.A.D. locked when you left the app.");
  });
  window.addEventListener("pagehide", () => {
    if (unlocked) lock("T.A.D. is locked. Enter your passphrase to continue.");
  });

  try {
    const descriptor = await storage.readDescriptor();
    if (descriptor) showUnlock();
    else showSetup();
  } catch (error) {
    showForm(
      "Private storage unavailable.",
      "T.A.D. cannot open its encrypted storage on this device. No unencrypted fallback will be used.",
      "",
      "Try again",
      async () => {
        const descriptor = await storage.readDescriptor();
        if (descriptor) showUnlock();
        else showSetup();
      }
    );
    setError(error.message);
  }

  return Object.freeze({
    lock,
    get state() { return vault.state; },
    async save(id, value) { return vault.save(id, value); },
    async get(id) { return vault.get(id); },
    async list() { return vault.list(); },
    async remove(id) { return vault.remove(id); }
  });
}

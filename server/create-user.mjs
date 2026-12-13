// Adds an owner account, or resets an owner's password. There is no sign-up page on purpose.
//   npm run create-user -- you@example.com "Your Name"
// The password is typed at a hidden prompt, or taken from NOBBL_PASSWORD when no terminal is attached.
import readline from "node:readline";
import { one, run, log } from "./db.mjs";
import { hashPassword, passwordProblem, endAllSessions } from "./auth.mjs";

const [email, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(" ").trim();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run create-user -- owner@example.com "Full Name"');
  process.exit(1);
}

function ask(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, a => { rl.close(); process.stdout.write("\n"); resolve(a); });
  });
}

const existing = one("SELECT * FROM users WHERE email = ?", email.toLowerCase());
const finalName = name || existing?.name;
if (!finalName) { console.error("Give the owner's name for a new account."); process.exit(1); }

let pw = process.env.NOBBL_PASSWORD;
if (!pw) {
  if (!process.stdin.isTTY) { console.error("No terminal: set NOBBL_PASSWORD for this one command."); process.exit(1); }
  pw = await ask("Password (12+ characters, hidden): ");
  const again = await ask("Same password again: ");
  if (pw !== again) { console.error("The two passwords differ. Nothing changed."); process.exit(1); }
}
const problem = passwordProblem(pw, { email, name: finalName });
if (problem) { console.error(problem + " Nothing changed."); process.exit(1); }

if (existing) {
  run("UPDATE users SET pass = ?, name = ? WHERE id = ?", hashPassword(pw), finalName, existing.id);
  endAllSessions(existing.id);
  log(null, `Password reset for ${finalName} from the server`);
  console.log(`Password updated for ${existing.email}. Their other sessions were signed out.`);
} else {
  run("INSERT INTO users (email, name, pass) VALUES (?, ?, ?)", email.toLowerCase(), finalName, hashPassword(pw));
  log(null, `Owner account added for ${finalName}`);
  console.log(`Owner account created for ${email.toLowerCase()}. Sign in at /login.`);
}

# Mail

Ben's webmail (IMAP/SMTP accounts, Go + SQLite + vanilla JS on the kit `github.com/bhr-tools/kit`).

Read `~/Dev/bhr-tools/Kit/CONVENTIONS.md` before changing the interface; a fix here is
checked in the other apps.

- Go tests: `nix shell nixpkgs#go -c go test ./...`
- JS tests: `nix shell nixpkgs#nodejs -c node --import ./vendor/github.com/bhr-tools/kit/web/node/register.mjs --test "tests/js/*.test.mjs"`
- e2e: `nix shell nixpkgs#go -c tests/e2e/run.sh` (build tag `e2e` serves sample mail;
  `MAIL_E2E_ACCOUNTS="perso:Perso,inp:INP"` gives several accounts)
- Screenshots: `APP=Mail TAGS=e2e SCRIPT=shots-mail.py ~/Dev/bhr-tools/Kit/tools/run.sh <rev|WORK> <port> <dir>`

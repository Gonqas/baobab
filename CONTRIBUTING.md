# Contributing to Baobab

Thanks for helping improve Baobab.

## Local Setup

```bash
npm install
cp backend/.env.example backend/.env
npm run seed
npm run dev:backend
npm run dev:admin
```

On Windows PowerShell:

```powershell
Copy-Item backend/.env.example backend/.env
```

## Validation

Run before opening a pull request:

```bash
npm run validate
```

## Pull Requests

- Keep changes focused.
- Do not commit generated installers, videos, SQLite databases or local `.env` files.
- Prefer generic wording and configurable names.
- Document any TV-specific compatibility change in `README.md`.

## Security

Do not report security issues in public issues if they expose credentials, file access or remote execution risks. Open a private security advisory or contact the maintainers.

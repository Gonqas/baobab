# Baobab

Baobab is an open-source local digital signage system for TVs, office screens, storefront displays and internal monitors.

The application code lives in [`qualitykeys-tv/`](qualitykeys-tv/). The original private project has been de-branded and converted into a reusable open-source codebase.

Quick start:

```bash
cd qualitykeys-tv
npm install
cp backend/.env.example backend/.env
npm run seed
npm run dev:backend
npm run dev:admin
```

On Windows PowerShell:

```powershell
cd qualitykeys-tv
npm install
Copy-Item backend/.env.example backend/.env
npm run seed
npm run dev:backend
npm run dev:admin
```

See [`qualitykeys-tv/README.md`](qualitykeys-tv/README.md) for full documentation.

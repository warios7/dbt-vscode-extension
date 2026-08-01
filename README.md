# Seamless dbt

Seamless dbt is a VS Code extension scaffold for making dbt projects feel native in the editor.

## What it includes

- Smart autocomplete for `ref`, `source`, `doc`, and macro names.
- Click-to-definition for models, sources, docs, and macros.
- CodeLens quick actions for previewing, testing, running parents, and running children.
- Preview results through `dbt show`, with an inspectable/filterable table and CSV export.
- Model and column lineage visualization using `target/manifest.json` when available, with filesystem fallback.
- Generate dbt models from selected SQL, open SQL files, or selected source definitions.
- Create/edit model and column docs, then save neatly back to schema YAML.
- Live compiled query preview on save.
- dbt code explanation, health checks, common SQL diagnostics, and dbt log viewing.
- Remote container friendly command execution: all dbt commands run through the VS Code extension host workspace shell.

## Getting started

1. Install dependencies with `npm install`.
2. Compile with `npm run compile`.
3. Press `F5` in VS Code to launch an extension development host.
4. Open a dbt project containing `dbt_project.yml`.

## GitHub release builds

This repository includes a GitHub Actions workflow that builds a `.vsix` package.

- Push to `main` to produce a downloadable workflow artifact.
- Push a version tag such as `v0.1.0` to create a GitHub Release with the `.vsix` attached.

```bash
git tag v0.1.0
git push origin v0.1.0
```

On another machine, download the VSIX from the GitHub Release and install it in VS Code with `Extensions: Install from VSIX`.

## Recommended settings

```json
{
  "seamlessDbt.dbtCommand": "dbt",
  "seamlessDbt.enableDeferToProd": true,
  "seamlessDbt.prodStatePath": "target/prod",
  "seamlessDbt.previewLimit": 500
}
```

For remote containers, install the extension in the remote side and set `seamlessDbt.dbtCommand` to the dbt executable available inside the container.

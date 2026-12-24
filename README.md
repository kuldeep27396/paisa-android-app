# Paisa

A phone app for India to record spending and split bills by voice, plus a small website for its public pages.

**Start with [`CONTEXT.md`](CONTEXT.md)**, then [`AGENTS.md`](AGENTS.md) and [`roadmap.md`](roadmap.md). The product document and the server API contract are in [`docs/`](docs/), the FastAPI server is in [`apps/backend/`](apps/backend/README.md), and everything for Google Play (guide, listing text, form answers, pictures) is in [`play-store/`](play-store/).

## Development

```sh
# phone app
cd apps/android && bun install && bun run dev

# website
bun install && bun run dev
```

This project is connected to [Lovable](https://lovable.dev); see the last section of `CONTEXT.md` for working alongside it.

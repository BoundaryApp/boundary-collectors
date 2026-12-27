# Contributing

[Clone and install](README.md#working-from-a-clone) the workspace, then run the check before opening a pull request:

```bash
bun run check
```

It runs the type check, the peer dependency check and the tests. GitHub runs the same check, a build and an install of the npm packages on every pull request.

The [privacy rules](README.md#privacy-rules) bind every fixture and test: generated data only, never real data with the names changed. To write a new source, library or writer, start from [Adding a package](README.md#adding-a-package).

Contributions are released under the [MIT License](LICENSE).

Maintainers cut releases as [`RELEASING.md`](RELEASING.md) describes.

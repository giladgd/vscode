# Curved editors in Code OSS

Open the [side-by-side diff](https://giladgd.github.io/vscode/), the [long diff with collapsed sections](https://giladgd.github.io/vscode/?view=folds), or the [three-way merge](https://giladgd.github.io/vscode/?view=merge). A desktop-sized browser works best.

The preview uses the native browser workbench, built-in TypeScript services, and Source Control view. Each tab gets a disposable repository. Saved edits and staging decisions stay in session storage for that tab. **Reset Demo** in the status bar restores the sample files and index after confirmation. It leaves editor settings alone.

## Try it

| Source Control entry | Things to try |
| --- | --- |
| **Changes** · `rates.ts` | Compare a removal, a two-line insertion, a growing function, and a route table longer than the viewport. The theme’s modified-line tint marks replacements. Green and red highlight the word edits. Hover over `shippingCost`. Use `»` to revert, `+` to stage a block, and the editor's **…** menu to try independent scrolling or aligned view. |
| **Changes** · `tracking.ts` | Follow the curved hidden-lines row across the gutter. Click the arrows by either line number to expand all 84 lines. Drag anywhere in the curve to resize the panes or use the toolbar’s **Toggle Collapse Unchanged Regions**. |
| **Staged Changes** · `labels.ts` | Inspect the index. Click `−` to unstage it and compare the working copy. |
| **Merge Changes** · `checkout.ts` | Review two blue changes and five red conflicts. Click the single checkmark (**Accept Non-Conflicting**) above each input, then **Resolve Simple Conflicts** in Result to merge the membership rule with the new fee and combine the two retry settings. Take the delivery estimate from the right and ignore the left. Accept both receipt fields in either order and edit the free-shipping threshold directly. |
| **Merge Changes** · `dispatch.ts` | Resolve three more conflicts separated by the weekly schedule, including deletion versus modification. Follow the 49 hidden lines across both curves. Expand them from any pane. Refold them using the fold icon on the first revealed line. Try scrolling from the result editor and resizing both gutters. |

A chevron accepts one input. The other stays open until you choose **Ignore** or **Append**. The second choice is inserted after the first. **Accept All** works like the chevrons on that input. Dotted edges track each decided side, and the Result stays highlighted until both decisions are made. Hover in the Result margin to reset one decision group. The wand labeled **Resolve** applies one compatible combination. The wand in the Result header applies all remaining order-independent combinations in one undo step.

Choose **… → Use Original Merge Editor Layout** to compare the previous layout with the curved one. This keeps your edits and the conflict state. With the experiment enabled, **Complete Merge** saves the result without staging in either layout. Use **+** in Source Control explicitly. The demo supports the supplied files, hunk and selection staging, unstaging and conflict resolution. It has no remote, commit or push action. Close a tab to end its session. F1 → **Diff Editor: Toggle Curved Connectors** and **Merge Editor: Toggle Curved Connectors** toggle the two experiments independently.

## How it works

The build makes a local Git merge with two unmerged files and exports only its synthetic objects, refs, index, working files and revision contents. The preview's SCM provider runs [wasm-git 0.0.17](https://github.com/petersalomonsen/wasm-git/tree/6250484764878a35ba374836465cbf2e54364994) in memory and opens native editor inputs. The original [libgit2 source](https://github.com/libgit2/libgit2/tree/v1.9.4), [build instructions and patches](https://github.com/petersalomonsen/wasm-git/tree/6250484764878a35ba374836465cbf2e54364994), and [license](https://giladgd.github.io/vscode/git/COPYING) cover the Git runtime. [Code OSS license](https://giladgd.github.io/vscode/LICENSE.txt) and [third-party notices](https://giladgd.github.io/vscode/ThirdPartyNotices.txt) are included in the site.

The browser cannot run the desktop Git extension. The preview provider, bundled examples, service worker, enabled defaults and deployment workflow live only on `diffCurves-preview`. A scoped service worker supplies cross-origin isolation for TypeScript project support. An initial reload is expected.

## Build and test

From the preview worktree root, use the Node version in `.nvmrc` and pnpm from `package.json`. Git must be installed. On an already bootstrapped Code OSS checkout, only the last install command is additional.

```sh
pnpm --filter code-oss-dev --filter vscode-extensions --filter typescript-language-features install --frozen-lockfile --ignore-scripts
pnpm --dir build install --frozen-lockfile --ignore-scripts
pnpm --dir remote --filter vscode-web install --frozen-lockfile --ignore-scripts
pnpm --dir scripts/curves-preview install --ignore-workspace --frozen-lockfile --ignore-scripts
node scripts/curves-preview/build.mts
pnpm exec playwright install --only-shell chromium
node scripts/curves-preview/test.mts
node scripts/curves-preview/serve.mts 8080
```

Open [the local site](http://127.0.0.1:8080/vscode/). To generate real repositories for the desktop editor, run `node scripts/curved-connectors-demo.mts --preview --json`. The `merge` folder contains all five examples. Each invocation creates new directories outside the checkout. The script also supports `--operation rebase` and `--operation cherry-pick`.

## Publish updates

Enable Actions and select GitHub Actions as the Pages source. Allow the `github-pages` environment to deploy `diffCurves-preview`. The workflow runs only for this fork and branch. It tests the site under `/vscode/` before uploading it. Only the deployment job has Pages write and OIDC permissions.

Commit editor changes to `diffCurves` first. From this worktree, bring those changes forward in one direction.

```sh
git fetch origin diffCurves
git merge --no-ff origin/diffCurves -m "chore(preview): sync editor changes"
git push origin diffCurves-preview
```

Check the [deployment run](https://github.com/giladgd/vscode/actions/workflows/curved-preview.yml) and the [published commit](https://giladgd.github.io/vscode/version.txt). To rerun the same smoke test against the deployed site, run `node scripts/curves-preview/test.mts https://giladgd.github.io/vscode/`. Keep upstream pull requests on `diffCurves`.

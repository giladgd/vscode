/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { VSBuffer } from '../../../../base/common/buffer.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../base/common/network.js';
import { constObservable, observableValue } from '../../../../base/common/observable.js';
import { ResourceTree } from '../../../../base/common/resourceTree.js';
import { basename } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { DiffEditorSelectionHunkToolbarContext } from '../../../../editor/browser/widget/diffEditor/features/gutterFeature.js';
import { ILanguageService } from '../../../../editor/common/languages/language.js';
import { IModelService } from '../../../../editor/common/services/model.js';
import { ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { localize } from '../../../../nls.js';
import { MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { CommandsRegistry } from '../../../../platform/commands/common/commands.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { IDialogService } from '../../../../platform/dialogs/common/dialogs.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { IDecorationsService } from '../../../services/decorations/common/decorations.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { ILifecycleService, LifecyclePhase } from '../../../services/lifecycle/common/lifecycle.js';
import { ITextFileService } from '../../../services/textfile/common/textfiles.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { MergeEditor } from '../../mergeEditor/browser/view/mergeEditor.js';
import { ISCMProvider, ISCMResource, ISCMResourceGroup, ISCMService, VIEW_PANE_ID } from '../common/scm.js';
import { loadRepository, PreviewFile, PreviewGit } from './curvesPreviewGit.js';

const revisionScheme = 'preview-git';
const rootUri = URI.from({ scheme: Schemas.tmp, authority: 'parcel-service', path: '/' });
const working = (file: PreviewFile) => URI.joinPath(rootUri, file.path);
const revision = (file: PreviewFile, ref: string) => working(file).with({ scheme: revisionScheme, authority: ref });

export async function registerCurvesPreview(base: string, view: string): Promise<URI> {
	const git = await loadRepository(base);
	class CurvesPreviewContribution extends Disposable {
		constructor(@IInstantiationService instantiationService: IInstantiationService) {
			super();
			this._register(instantiationService.createInstance(Preview, git, view));
		}
	}
	registerWorkbenchContribution2('workbench.contrib.curvesPreview', CurvesPreviewContribution, WorkbenchPhase.BlockStartup);
	return rootUri;
}

class ChangeGroup implements ISCMResourceGroup {
	readonly resources: ISCMResource[] = [];
	readonly resourceTree: ResourceTree<ISCMResource, ISCMResourceGroup> = new ResourceTree(this, rootUri);
	readonly onDidChange = Event.None;
	readonly contextValue = undefined;
	readonly hideWhenEmpty = true;
	readonly multiDiffEditorEnableViewChanges = false;

	constructor(
		readonly provider: ISCMProvider,
		readonly id: string,
		readonly label: string,
		readonly onDidChangeResources: Event<void>
	) { }

	update(resources: ISCMResource[]): void {
		this.resourceTree.clear();
		this.resources.splice(0, this.resources.length, ...resources);
		for (const resource of resources) {
			this.resourceTree.add(resource.sourceUri, resource);
		}
	}
}

// A native SCM provider for this Pages build only. The regular Code OSS web
// build has no process host to run the desktop Git extension.
class Preview extends Disposable {
	private readonly change = this._register(new Emitter<void>());
	private readonly count = observableValue(this, 0);
	private readonly groups: ChangeGroup[];

	constructor(
		private readonly git: PreviewGit,
		view: string,
		@ISCMService scm: ISCMService,
		@IModelService private readonly models: IModelService,
		@ITextModelService resolver: ITextModelService,
		@ILanguageService languages: ILanguageService,
		@IFileService files: IFileService,
		@ITextFileService private readonly textFiles: ITextFileService,
		@IEditorService private readonly editors: IEditorService,
		@ILifecycleService lifecycle: ILifecycleService,
		@IDecorationsService decorations: IDecorationsService,
		@IWorkbenchLayoutService layout: IWorkbenchLayoutService,
		@IViewsService views: IViewsService,
		@IDialogService dialogs: IDialogService,
		@INotificationService private readonly notifications: INotificationService
	) {
		super();
		this._register(resolver.registerTextModelContentProvider(revisionScheme, {
			provideTextContent: async uri => {
				const file = this.findFile(uri);
				if (!file) { return null; }
				const revisions: Record<string, string> = { index: file.index, head: file.head, ...file.conflict };
				const text = Object.hasOwn(revisions, uri.authority) ? revisions[uri.authority] : undefined;
				return text === undefined ? null : models.createModel(text, languages.createByFilepathOrFirstLine(uri), uri);
			}
		}));

		const input = models.createModel('', null, URI.parse('vscode-scm:/preview/input'));
		const groups: ChangeGroup[] = [];
		const provider: ISCMProvider = {
			id: 'previewGit', providerId: 'previewGit', name: 'parcel-service', label: 'Git', rootUri, groups,
			onDidChangeResourceGroups: Event.None, onDidChangeResources: this.change.event,
			inputBoxTextModel: input,
			activeRepositoryName: constObservable('parcel-service'),
			contextValue: constObservable(undefined),
			count: this.count,
			commitTemplate: constObservable(''),
			historyProvider: constObservable(undefined),
			artifactProvider: constObservable(undefined),
			actionButton: constObservable(undefined),
			statusBarCommands: constObservable([{ id: 'preview.reset', title: '$(discard) ' + localize('preview.resetStatus', "Reset Demo"), tooltip: localize('preview.resetHint', "Reset the Git repository in this tab") }]),
			getOriginalResource: async uri => {
				const file = this.findFile(uri);
				return file ? revision(file, 'index') : null;
			},
			dispose: () => input.dispose()
		};
		groups.push(
			new ChangeGroup(provider, 'merge', localize('preview.merge', "Merge Changes"), this.change.event),
			new ChangeGroup(provider, 'index', localize('preview.index', "Staged Changes"), this.change.event),
			new ChangeGroup(provider, 'workingTree', localize('preview.work', "Changes"), this.change.event)
		);
		this.groups = groups;
		this.refresh();
		const repo = this._register(scm.registerSCMProvider(provider));
		repo.input.visible = false;
		this._register(decorations.registerDecorationsProvider({
			label: 'Git',
			onDidChange: Event.map(this.change.event, () => git.files.map(working)),
			provideDecorations: uri => {
				const group = groups.find(g => g.resources.some(r => r.sourceUri.toString() === uri.toString()));
				if (!group) { return undefined; }
				const conflict = group.id === 'merge';
				return {
					letter: conflict ? '!' : 'M',
					color: conflict ? 'list.errorForeground' : 'list.warningForeground',
					tooltip: group.label
				};
			}
		}));

		this._register(textFiles.files.onDidSave(({ model }) => {
			const file = this.findFile(model.resource);
			if (file && model.resource.scheme === rootUri.scheme && model.textEditorModel) {
				git.write(file, model.textEditorModel.getValue());
				this.refresh();
			}
		}));
		this._register(CommandsRegistry.registerCommand('preview.reset', async () => {
			const result = await dialogs.confirm({
				message: localize('preview.confirmReset', "Reset the demo repository?"),
				detail: localize('preview.resetDetails', "This discards edits and staged changes in this tab and restores all sample conflicts."),
				primaryButton: localize('preview.confirm', "Reset Demo")
			});
			if (result.confirmed) {
				git.reset();
				location.reload();
			}
		}));
		this.registerActions();

		const init = async () => {
			await files.createFolder(URI.joinPath(rootUri, 'src'));
			await Promise.all(git.files.map(file => files.writeFile(working(file), VSBuffer.fromString(file.content))));
			await lifecycle.when(LifecyclePhase.Restored);
			await views.openView(VIEW_PANE_ID);
			const size = layout.getSize(Parts.SIDEBAR_PART);
			if (size.width > 240) {
				layout.setSize(Parts.SIDEBAR_PART, { ...size, width: 240 });
			}
			const preferred = view === 'merge' ? 'checkout.ts' : view === 'folds' ? 'tracking.ts' : 'rates.ts';
			const resources = this.groups.flatMap(g => g.resources);
			const active = resources.find(r => basename(r.sourceUri) === preferred && r.resourceGroup.id !== 'index')
				?? resources.find(r => basename(r.sourceUri) === preferred) ?? resources[0];
			await active?.open(false);
		};
		init().catch(error => notifications.error(error));
	}

	private findFile(uri: URI): PreviewFile | undefined {
		return this.git.files.find(file => working(file).path === uri.path);
	}

	private refresh(): void {
		const status = this.git.status();
		const [merge, staged, changes] = this.groups;
		merge.update(status.filter(s => s.conflict).map(s => this.resource(merge, s.file)));
		staged.update(status.filter(s => s.staged).map(s => this.resource(staged, s.file)));
		changes.update(status.filter(s => s.modified).map(s => this.resource(changes, s.file)));
		this.count.set(status.filter(s => s.conflict || s.modified || s.staged).length, undefined);
		this.change.fire();
	}

	private resource(resourceGroup: ISCMResourceGroup, file: PreviewFile): ISCMResource {
		const sourceUri = working(file);
		const merge = resourceGroup.id === 'merge';
		const staged = resourceGroup.id === 'index';
		const original = revision(file, staged ? 'head' : 'index');
		const modified = staged ? revision(file, 'index') : sourceUri;
		const tooltip = merge ? localize('preview.conflict', "Both Modified") : localize('preview.modified', "Modified");
		return {
			resourceGroup, sourceUri, command: undefined, contextValue: undefined,
			decorations: { tooltip, icon: merge ? Codicon.warning : Codicon.diffModified },
			multiDiffEditorOriginalUri: merge ? undefined : original,
			multiDiffEditorModifiedUri: merge ? undefined : modified,
			open: async preserveFocus => {
				const options = { pinned: true, preserveFocus };
				if (merge) {
					await this.editors.openEditor({
						base: { resource: revision(file, 'base') },
						input1: { resource: revision(file, 'incoming'), label: localize('preview.incoming', "Incoming"), description: '$(git-commit) ' + this.git.incoming, detail: 'express-delivery' },
						input2: { resource: revision(file, 'current'), label: localize('preview.current', "Current"), description: '$(git-commit) ' + this.git.current, detail: 'main', isCurrent: true },
						result: { resource: sourceUri }, options
					});
				} else {
					await this.editors.openEditor({
						original: { resource: original }, modified: { resource: modified },
						label: staged ? localize('preview.staged', "{0} (Index)", basename(sourceUri)) : localize('preview.unstaged', "{0} (Working Tree)", basename(sourceUri)),
						options
					});
				}
			}
		};
	}

	private registerActions(): void {
		this._register(MenuRegistry.appendMenuItem(MenuId.EditorContent, {
			command: { id: 'mergeEditor.acceptMerge', title: localize('preview.complete', "Complete Merge") },
			when: ContextKeyExpr.and(ContextKeyExpr.has('isMergeResultEditor'), ContextKeyExpr.regex('mergeEditorBaseUri', /^preview-git:/))
		}));
		for (const [menu, title] of [
			[MenuId.DiffEditorHunkToolbar, localize('preview.stageHunk', "Stage Block")],
			[MenuId.DiffEditorSelectionToolbar, localize('preview.stageLines', "Stage Selection")]
		] as const) {
			this._register(MenuRegistry.appendMenuItem(menu, {
				command: { id: 'preview.stageBlock', title, icon: Codicon.plus },
				group: 'primary', order: 10,
				when: ContextKeyExpr.regex('diffEditorOriginalUri', /^preview-git:\/\/index\//)
			}));
		}
		this._register(CommandsRegistry.registerCommand('preview.stageBlock', (_, context: DiffEditorSelectionHunkToolbarContext) => {
			const file = this.findFile(context.modifiedUri);
			if (file) { this.stage(file, context.originalWithModifiedChanges); }
		}));
		for (const unstage of [false, true]) {
			const id = unstage ? 'preview.unstage' : 'preview.stage';
			const title = unstage ? localize('preview.unstage', "Unstage Changes") : localize('preview.stage', "Stage Changes");
			this._register(MenuRegistry.appendMenuItem(MenuId.SCMResourceContext, {
				command: { id, title, icon: unstage ? Codicon.remove : Codicon.plus },
				group: 'inline',
				when: ContextKeyExpr.and(ContextKeyExpr.equals('scmProvider', 'previewGit'), unstage ? ContextKeyExpr.equals('scmResourceGroup', 'index') : ContextKeyExpr.notEquals('scmResourceGroup', 'index')),
			}));
			this._register(CommandsRegistry.registerCommand(id, async (_, ...resources: ISCMResource[]) => {
				for (const resource of resources) {
					const file = this.findFile(resource.sourceUri);
					if (!file) { continue; }
					if (!unstage) {
						const pane = this.editors.activeEditorPane;
						if (resource.resourceGroup.id === 'merge' && ((pane instanceof MergeEditor && pane.model?.resultTextModel.uri.path === resource.sourceUri.path && pane.model.hasUnhandledConflicts.get()) || /^<{7}/m.test(file.content))) {
							this.notifications.info(localize('preview.resolveFirst', "Complete the merge before staging this file."));
							continue;
						}
						await this.textFiles.save(resource.sourceUri);
					}
					this.stage(file, unstage ? file.head : file.content);
				}
			}));
		}
	}

	private stage(file: PreviewFile, text: string): void {
		this.git.stage(file, text);
		const index = this.models.getModel(revision(file, 'index'));
		if (index) { this.models.updateModel(index, text); }
		this.refresh();
	}
}

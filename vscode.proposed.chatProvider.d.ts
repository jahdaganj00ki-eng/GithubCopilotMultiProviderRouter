/*---------------------------------------------------------------------------------------------
 *  Vendored subset of microsoft/vscode src/vscode-dts/vscode.proposed.chatProvider.d.ts
 *  Trimmed to the surface this extension uses so it type-checks standalone against
 *  @types/vscode. Re-sync from upstream when bumping engines.vscode.
 *--------------------------------------------------------------------------------------------*/

declare module 'vscode' {

	export interface ProvideLanguageModelChatResponseOptions {
		readonly requestInitiator: string;
		readonly modelConfiguration?: {
			readonly [key: string]: any;
		};
		readonly includeEncryptedThinking?: boolean;
	}

	export interface PrepareLanguageModelChatModelOptions {
		readonly configuration?: {
			readonly [key: string]: any;
		};
	}

	export type LanguageModelResponsePart2 = LanguageModelTextPart | LanguageModelToolCallPart;

	export interface LanguageModelChatProvider<T extends LanguageModelChatInformation = LanguageModelChatInformation> {
		provideLanguageModelChatInformation(options: PrepareLanguageModelChatModelOptions, token: CancellationToken): ProviderResult<T[]>;
		provideLanguageModelChatResponse(model: T, messages: readonly LanguageModelChatRequestMessage[], options: ProvideLanguageModelChatResponseOptions, progress: Progress<LanguageModelResponsePart2>, token: CancellationToken): Thenable<void>;
		provideTokenCount?(model: T, text: string | LanguageModelChatRequestMessage, token: CancellationToken): ProviderResult<number>;
	}

	export namespace lm {
		export function registerLanguageModelChatProvider(vendor: string, provider: LanguageModelChatProvider): Disposable;
		export function registerChatModelProvider(vendor: string, provider: LanguageModelChatProvider): Disposable;
	}
}
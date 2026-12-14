/**
 * compiler.ts — 스케치 컴파일 및 에러 파싱
 *
 * arduino-cli compile 을 실행하고
 * 컴파일 에러를 VS Code Diagnostics로 매핑합니다.
 */
import * as vscode from 'vscode';
import { runCli } from './arduino-cli';
import { getState } from './config';
import { getSketchPath, getBuildPath } from './utils';
import { isPlaceholderFqbn } from './board-manager';
import * as path from 'path';

/** 컴파일 에러를 담을 DiagnosticCollection */
let diagnosticCollection: vscode.DiagnosticCollection;

export let lastCompileMemory: {
    flashCurrent: number; flashMax: number;
    ramCurrent: number; ramMax: number;
} | undefined = undefined;

export function getLastCompileMemory() {
    return lastCompileMemory;
}

/** 메모리 사용량 파싱 결과 방출을 위한 이벤트 */
export const onDidCompile = new vscode.EventEmitter<{
    flashCurrent: number; flashMax: number;
    ramCurrent: number; ramMax: number;
} | undefined>();

/** 출력 채널 */
let outputChannel: vscode.OutputChannel;

/**
 * 컴파일러 모듈을 초기화합니다.
 * @param context 확장 컨텍스트
 */
export function initCompiler(context: vscode.ExtensionContext): void {
    diagnosticCollection =
        vscode.languages.createDiagnosticCollection('arduino');
    context.subscriptions.push(diagnosticCollection);

    outputChannel = vscode.window.createOutputChannel('Arduino');
    context.subscriptions.push(outputChannel);
    context.subscriptions.push(onDidCompile);
}

/**
 * 컴파일 에러 문자열을 파싱하여 Diagnostic 배열로 변환합니다.
 * GCC 에러 형식: 파일경로:줄번호:컬럼: error/warning: 메시지
 * @param output 컴파일 출력 텍스트
 * @returns 파일별 Diagnostic 맵
 */
function parseCompileErrors(
    output: string
): Map<string, vscode.Diagnostic[]> {
    const diagnosticMap = new Map<string, vscode.Diagnostic[]>();
    // GCC 형식: /path/file.ino:10:5: error: expected ';'
    const errorRegex =
        /^(.+?):(\d+):(\d+):\s*(error|warning|note):\s*(.+)$/gm;

    let match: RegExpExecArray | null;
    while ((match = errorRegex.exec(output)) !== null) {
        const [, filePath, lineStr, colStr, severity, message] = match;
        const line = Math.max(0, parseInt(lineStr, 10) - 1);
        const col = Math.max(0, parseInt(colStr, 10) - 1);

        const diagSeverity =
            severity === 'error'
                ? vscode.DiagnosticSeverity.Error
                : severity === 'warning'
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Information;

        const range = new vscode.Range(line, col, line, col + 1);
        const diagnostic = new vscode.Diagnostic(range, message, diagSeverity);
        diagnostic.source = 'Arduino';

        const normalizedPath = path.normalize(filePath);
        const existing = diagnosticMap.get(normalizedPath) ?? [];
        existing.push(diagnostic);
        diagnosticMap.set(normalizedPath, existing);
    }

    return diagnosticMap;
}

/**
 * 현재 열린 스케치를 컴파일합니다.
 */
export async function compile(): Promise<boolean> {
    const state = getState();

    if (!state.selectedFqbn) {
        const action = await vscode.window.showWarningMessage(
            vscode.l10n.t('No board selected.'),
            vscode.l10n.t('Select Board')
        );
        if (action === vscode.l10n.t('Select Board')) {
            await vscode.commands.executeCommand('arduino.selectBoard');
        }
        return false;
    }

    if (isPlaceholderFqbn(state.selectedFqbn)) {
        const action = await vscode.window.showWarningMessage(
            vscode.l10n.t('ESP32 Family Device cannot be compiled directly. Please select your exact ESP32 board model.'),
            vscode.l10n.t('Select Board')
        );
        if (action === vscode.l10n.t('Select Board')) {
            await vscode.commands.executeCommand('arduino.selectBoard');
        }
        return false;
    }

    // 현재 워크스페이스 또는 열린 파일의 디렉토리를 스케치 경로로 사용
    const sketchPath = getSketchPath();
    if (!sketchPath) {
        vscode.window.showErrorMessage(
            vscode.l10n.t('Please open a folder containing a .ino file.')
        );
        return false;
    }

    // 이전 진단 정보 초기화
    diagnosticCollection.clear();

    outputChannel.clear();
    outputChannel.show(true);
    outputChannel.appendLine(
        vscode.l10n.t('[Compile Start] Board: {0} ({1})', state.selectedBoardName!, state.selectedFqbn)
    );
    outputChannel.appendLine(vscode.l10n.t('[Sketch Path] {0}', sketchPath));
    outputChannel.appendLine('─'.repeat(60));

    try {
        const success = await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: vscode.l10n.t('Compiling Arduino...'),
                cancellable: false,
            },
            async () => {
                // Clangd 지원 및 빠른 빌드를 위해 컴파일 결과물을 .vscode/build 에 저장합니다.
                const buildPath = getBuildPath(sketchPath);

                const args = ['compile', '--fqbn', state.selectedFqbn!, '--build-path', buildPath, sketchPath];
                const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');
                const result = await runCli(
                    args,
                    {
                        timeout: 300_000,
                        onStdout: (data) => outputChannel.append(stripAnsi(data)),
                        onStderr: (data) => outputChannel.append(stripAnsi(data))
                    }
                );

                if (result.exitCode === 0) {
                    outputChannel.appendLine('─'.repeat(60));
                    outputChannel.appendLine(`✅ ${vscode.l10n.t('Compile successful!')}`);

                    // 메모리 파싱 (예: "Sketch uses 444 bytes (1%) of program storage space. Maximum is 32256 bytes.")
                    const flashRegex = /(?:Sketch|스케치).*?(\d+).*?\((\d+)%\).*?(?:Maximum|최대).*?(\d+)/i;
                    const ramRegex = /(?:Global variables|전역 변수).*?(\d+).*?\((\d+)%\).*?(?:Maximum|최대).*?(\d+)/i;

                    const flashMatch = result.stdout.match(flashRegex);
                    const ramMatch = result.stdout.match(ramRegex);
                    
                    if (flashMatch && ramMatch) {
                        lastCompileMemory = {
                            flashCurrent: parseInt(flashMatch[1], 10),
                            flashMax: parseInt(flashMatch[3], 10),
                            ramCurrent: parseInt(ramMatch[1], 10),
                            ramMax: parseInt(ramMatch[3], 10)
                        };
                        onDidCompile.fire(lastCompileMemory);
                    } else if (lastCompileMemory) {
                        // 만약 출력은 없지만(캐시된 빌드 등) 이전 메모리 기록이 있다면 그것을 유지하고 다시 쏴줍니다.
                        onDidCompile.fire(lastCompileMemory);
                    } else {
                        // 파싱 실패 또는 출력 형식이 다를 경우
                        lastCompileMemory = undefined;
                        onDidCompile.fire(undefined);
                    }

                    // 컴파일 성공 시 IntelliSense 업데이트 (방금 컴파일한 스케치 경로 그대로 전달)
                    import('./intellisense').then(m => m.updateIntelliSense(sketchPath).catch(() => { }));

                    vscode.window.showInformationMessage(vscode.l10n.t('Arduino compile successful!'));
                } else {
                    outputChannel.appendLine('─'.repeat(60));
                    outputChannel.appendLine(`❌ ${vscode.l10n.t('Compile failed')}`);
                    lastCompileMemory = undefined;
                    onDidCompile.fire(undefined);

                    // 에러 파싱 및 Diagnostics 등록
                    const fullOutput = `${result.stdout}\n${result.stderr}`;
                    const diagnosticMap = parseCompileErrors(fullOutput);

                    for (const [filePath, diagnostics] of diagnosticMap) {
                        const uri = vscode.Uri.file(filePath);
                        diagnosticCollection.set(uri, diagnostics);
                    }

                    vscode.window.showErrorMessage(vscode.l10n.t('Arduino compile failed. Check the output channel.'));
                }

                return result.exitCode === 0;
            }
        );
        return success === true;
    } catch (error) {
        const message =
            error instanceof Error ? error.message : vscode.l10n.t('Unknown error');
        outputChannel.appendLine(vscode.l10n.t('Error: {0}', message));
        vscode.window.showErrorMessage(vscode.l10n.t('Compile error: {0}', message));
        return false;
    }
}

/**
 * 출력 채널 인스턴스를 반환합니다 (다른 모듈에서 사용).
 */
export function getOutputChannel(): vscode.OutputChannel {
    return outputChannel;
}

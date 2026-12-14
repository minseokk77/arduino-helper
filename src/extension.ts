/**
 * extension.ts — Arduino Helper 확장 진입점
 *
 * 모든 명령어를 등록하고 확장의 생명주기를 관리합니다.
 */
import * as vscode from 'vscode';
import { checkCliInstalled } from './arduino-cli';
import { initCompiler, getOutputChannel } from './compiler';
import { closeSerialMonitor } from './serial-monitor';
import { initStatusBar, updateStatusBar } from './status-bar';
import { updateState, initWorkspaceState, onDidChangeState } from './config';
import { ArduinoSidebarProvider } from './sidebar';
import { installCliIfNeeded } from './auto-download';
import { ArduinoTaskProvider } from './task-provider';
import { updateAll } from './updater';
import { checkAndInstallDependencies } from './dependency-manager';
import { registerCommands } from './command-dispatcher';

/**
 * 확장이 활성화될 때 호출됩니다.
 * @param context 확장 컨텍스트
 */
export async function activate(
    context: vscode.ExtensionContext
): Promise<void> {
    // 작업 공간 상태 초기화 (저장된 보드/포트 설정 복원)
    initWorkspaceState(context);

    // 컴파일러 및 상태바 초기화
    initCompiler(context);
    initStatusBar(context);

    // arduino-cli 자동 다운로드 검사 및 수행
    const cliPath = await installCliIfNeeded(context);

    if (cliPath) {
        // 직접 다운로드한 로컬 바이너리가 있다면 State에 세팅 (config.ts가 우선 사용)
        updateState({ downloadedCliPath: cliPath });
    } else {
        const version = await checkCliInstalled();
        if (!version) {
            const action = await vscode.window.showErrorMessage(
                vscode.l10n.t('arduino-cli not found. Please install it and try again.'),
                vscode.l10n.t('Open Installation Guide')
            );
            if (action === vscode.l10n.t('Open Installation Guide')) {
                vscode.env.openExternal(
                    vscode.Uri.parse('https://arduino.github.io/arduino-cli/latest/installation/')
                );
            }
            return;
        }
    }

    // 사이드바 등록 (Webview) 및 구독 정리 등록
    const sidebarProvider = new ArduinoSidebarProvider(context);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('arduino-sidebar', sidebarProvider)
    );

    // 런타임 상태(Board, Port 등) 변경 시 상태바와 사이드바 자동 동기화
    context.subscriptions.push(
        onDidChangeState(() => {
            updateStatusBar();
            sidebarProvider.updateState();
        })
    );

    // 환경설정(Board, Port)이 바뀔 때 사이드바 웹뷰도 업데이트
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration('arduino.fqbn') || e.affectsConfiguration('arduino.port')) {
                sidebarProvider.updateState();
            }
        })
    );

    // 태스크 제공자(TaskProvider) 등록 (Ctrl+Shift+B 연동)
    context.subscriptions.push(
        vscode.tasks.registerTaskProvider(
            ArduinoTaskProvider.ArduinoType,
            new ArduinoTaskProvider()
        )
    );

    // 명령어 등록 모듈 호출 (SRP 분리)
    registerCommands(context, sidebarProvider);

    // 설정: 자동 업데이트 체크 (확장 활성화를 차단하지 않도록 비동기 실행)
    const config = vscode.workspace.getConfiguration('arduino');
    if (config.get<boolean>('autoUpdate')) {
        updateAll().catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            getOutputChannel().appendLine(`[Arduino Helper] 자동 업데이트 실패: ${msg}`);
        });
    }

    // arduino.json을 스캔하여 누락된 라이브러리 자동 설치 (비동기 백그라운드)
    checkAndInstallDependencies().catch(() => { });
}

/**
 * 확장이 비활성화될 때 호출됩니다.
 */
export function deactivate(): void {
    closeSerialMonitor();
}

/**
 * serial-monitor.ts — 시리얼 모니터
 *
 * VS Code Terminal API를 사용하여 arduino-cli monitor 를 실행합니다.
 */
import * as vscode from 'vscode';
import { spawn, ChildProcess } from 'child_process';
import { getConfig, getState } from './config';
import { sendDataToPlotter } from './webviews/serial-plotter';

/** 활성 시리얼 모니터 터미널 탭 (export 하여 외부에서도 닫을 수 있게) */
export let monitorTerminal: vscode.Terminal | undefined;
/** 내부 arduino-cli 프로세스 */
let monitorProcess: ChildProcess | undefined;

/** 내보내기용 시리얼 로그 버퍼 (최대 5000 청크 유지) */
export const serialLogBuffer: string[] = [];
const MAX_LOG_CHUNKS = 5000;
const LOG_TRIM_BATCH = 500;
let closeTerminalDisposable: vscode.Disposable | undefined;


/**
 * 시리얼 모니터를 엽니다.
 * 이미 열려있으면 기존 터미널을 활성화합니다.
 */
export async function openSerialMonitor(): Promise<void> {
    const state = getState();
    const config = getConfig();

    if (!state.selectedPort) {
        const action = await vscode.window.showWarningMessage(
            vscode.l10n.t('No port selected.'),
            vscode.l10n.t('Select Port')
        );
        if (action === vscode.l10n.t('Select Port')) {
            await vscode.commands.executeCommand('arduino.selectBoard');
        }
        return;
    }

    // 보드레이트 선택 (QuickPick)
    const baudRates = [
        '9600',
        '19200',
        '38400',
        '57600',
        '115200',
        '230400',
        '460800',
        '921600',
    ];

    const selectedBaud = await vscode.window.showQuickPick(baudRates, {
        placeHolder: vscode.l10n.t('Select baud rate (default: {0})', config.defaultBaudRate),
    });

    const baudRate = selectedBaud
        ? parseInt(selectedBaud, 10)
        : config.defaultBaudRate;

    // 기존 시리얼 모니터 터미널이 있으면 종료
    if (monitorTerminal) {
        closeSerialMonitor();
    }

    const cliPath = config.cliPath;
    const args = [
        'monitor',
        '-p',
        state.selectedPort,
        '--config',
        `baudrate=${baudRate}`,
    ];

    // 가상 터미널 (Pseudoterminal)을 생성하여 arduino-cli 출력 가로채기
    const pty = new SerialMonitorPty(cliPath, args, state.selectedPort);

    monitorTerminal = vscode.window.createTerminal({
        name: vscode.l10n.t('Serial ({0})', state.selectedPort),
        pty: pty,
        iconPath: new vscode.ThemeIcon('plug'),
    });

    monitorTerminal.show();

    // 기존 터미널 닫힘 리스너 정리 후 단일 등록 (메모리 누수 방지)
    closeTerminalDisposable?.dispose();
    const currentTerminal = monitorTerminal;
    closeTerminalDisposable = vscode.window.onDidCloseTerminal((terminal) => {
        if (terminal === currentTerminal) {
            monitorTerminal = undefined;
            if (monitorProcess) {
                monitorProcess.kill();
                monitorProcess = undefined;
            }
            closeTerminalDisposable?.dispose();
            closeTerminalDisposable = undefined;
        }
    });
}

/**
 * 시리얼 모니터를 강제 종료합니다.
 */
export function closeSerialMonitor(): void {
    closeTerminalDisposable?.dispose();
    closeTerminalDisposable = undefined;
    if (monitorProcess) {
        monitorProcess.kill();
        monitorProcess = undefined;
    }
    if (monitorTerminal) {
        monitorTerminal.dispose();
        monitorTerminal = undefined;
    }
}

/**
 * 시리얼 모니터가 열려있을 때 보드로 데이터를 보냅니다 (TX).
 */
export async function sendDataToSerialMonitor(): Promise<void> {
    if (!monitorProcess) {
        vscode.window.showWarningMessage(vscode.l10n.t('Serial Monitor process is not running.'));
        return;
    }

    const input = await vscode.window.showInputBox({
        prompt: vscode.l10n.t('Enter text to send to the Serial Monitor'),
        placeHolder: vscode.l10n.t('e.g.: AT, HELLO...'),
    });

    if (input !== undefined) {
        // stdin으로 데이터 밀어넣기 (아두이노의 경우 주로 LF 또는 CRLF를 끝에 요구)
        monitorProcess.stdin?.write(input + '\n');
    }
}

/**
 * 시리얼 로그를 파일로 내보냅니다.
 */
export async function exportSerialLog(): Promise<void> {
    if (serialLogBuffer.length === 0) {
        vscode.window.showInformationMessage(vscode.l10n.t('Serial log is empty.'));
        return;
    }

    const uri = await vscode.window.showSaveDialog({
        saveLabel: vscode.l10n.t('Export'),
        filters: {
            'Text Files': ['txt', 'csv', 'log'],
            'All Files': ['*']
        },
        defaultUri: vscode.Uri.file('arduino_serial_log.txt')
    });

    if (uri) {
        const content = serialLogBuffer.join('');
        await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
        vscode.window.showInformationMessage(vscode.l10n.t('Serial log exported successfully!'));
    }
}

/**
 * Pseudoterminal (가상 터미널) 제어 객체
 * VS Code의 터미널 UI와 Node.js의 ChildProcess 연결
 */
class SerialMonitorPty implements vscode.Pseudoterminal {
    private writeEmitter = new vscode.EventEmitter<string>();
    private closeEmitter = new vscode.EventEmitter<number>();
    private isNewLine = true;
    private useHex = false;
    private useTimestamps = false;
    private configListener: vscode.Disposable | undefined;

    onDidWrite: vscode.Event<string> = this.writeEmitter.event;
    onDidClose?: vscode.Event<number> = this.closeEmitter.event;

    constructor(private cliPath: string, private args: string[], private port: string) {
        this.refreshDisplaySettings();
    }

    private refreshDisplaySettings(): void {
        const vscodeConfig = vscode.workspace.getConfiguration('arduino');
        this.useHex = vscodeConfig.get<boolean>('serialHexView', false);
        this.useTimestamps = vscodeConfig.get<boolean>('serialTimestamps', false);
    }

    open(_initialDimensions: vscode.TerminalDimensions | undefined): void {
        this.configListener = vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration('arduino.serialHexView') || e.affectsConfiguration('arduino.serialTimestamps')) {
                this.refreshDisplaySettings();
            }
        });

        this.writeEmitter.fire(`\x1b[32m[Arduino Helper] Connecting to ${this.port}...\x1b[0m\r\n`);

        monitorProcess = spawn(this.cliPath, this.args, {
            env: { ...process.env },
            windowsHide: true,
        });

        monitorProcess.stdout?.on('data', (data: Buffer) => {
            let outputStr = '';
            let rawText: string | undefined;

            if (this.useHex) {
                // Hex 뷰: 0A 1F 2B 형식
                outputStr = Array.from(data).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ') + ' ';
            } else {
                rawText = data.toString();
                if (this.useTimestamps) {
                    const now = new Date();
                    const ts = `\x1b[90m[${now.toISOString().replace('T', ' ').replace('Z', '')}]\x1b[0m `;
                    
                    // 청크 단위 데이터에서 줄바꿈 이후에만 타임스탬프가 붙도록 처리
                    for (let i = 0; i < rawText.length; i++) {
                        if (this.isNewLine) {
                            outputStr += ts;
                            this.isNewLine = false;
                        }
                        outputStr += rawText[i];
                        if (rawText[i] === '\n') {
                            this.isNewLine = true;
                        }
                    }
                } else {
                    outputStr = rawText;
                }
            }

            // 저장용 버퍼에 추가 (ANSI 컬러 코드 제거, 분할상환 O(1) 트리밍)
            const plainText = outputStr.replace(/\x1b\[[0-9;]*m/g, '');
            serialLogBuffer.push(plainText);
            if (serialLogBuffer.length > MAX_LOG_CHUNKS + LOG_TRIM_BATCH) {
                serialLogBuffer.splice(0, LOG_TRIM_BATCH);
            }

            // 터미널에는 줄바꿈 보정을 위해 LF를 CRLF로 변경하여 출력
            this.writeEmitter.fire(outputStr.replace(/\r?\n/g, '\r\n'));

            // 시리얼 플로터로 데이터 브로드캐스트 (기존 문자열 그대로)
            sendDataToPlotter(rawText ?? data.toString());
        });

        monitorProcess.stderr?.on('data', (data: Buffer) => {
            const str = data.toString();
            this.writeEmitter.fire(`\x1b[31m${str.replace(/\r?\n/g, '\r\n')}\x1b[0m`);
        });

        monitorProcess.on('close', (code: number | null) => {
            this.writeEmitter.fire(`\r\n\x1b[31m[Arduino Helper] Disconnected (Exit Code: ${code})\x1b[0m\r\n`);
            monitorProcess = undefined;
        });

        monitorProcess.on('error', (err: Error) => {
            this.writeEmitter.fire(`\r\n\x1b[31m[Error] Failed to start monitor: ${err.message}\x1b[0m\r\n`);
            monitorProcess = undefined;
        });
    }

    close(): void {
        this.configListener?.dispose();
        this.configListener = undefined;
        // 터미널 탭이 닫히면 프로세스 강제 킬
        if (monitorProcess) {
            monitorProcess.kill();
            monitorProcess = undefined;
        }
        this.writeEmitter.dispose();
        this.closeEmitter.dispose();
    }

    // 사용자가 터미널 창 안에 타이핑하는 것을 실시간으로 보드에 전송하려면
    // handleInput 메서드를 통해 아래처럼 구현 가능합니다 (선택사항, 에코 기능 주의).
    /*
    handleInput(data: string): void {
        if (monitorProcess && monitorProcess.stdin) {
            monitorProcess.stdin.write(data);
        }
    }
    */
}

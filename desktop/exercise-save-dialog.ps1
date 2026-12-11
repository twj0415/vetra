$ErrorActionPreference = 'Stop'
$fixtureProcess = Get-Process -Id ([int]$env:VETRA_FIXTURE_DIALOG_PID)
if ($fixtureProcess.Path -ne $env:VETRA_FIXTURE_DIALOG_HOST) { throw 'Unexpected dialog owner' }
$selected = $env:VETRA_FIXTURE_DIALOG_PATH
$expectedExtension = $env:VETRA_FIXTURE_DIALOG_EXTENSION
if ($expectedExtension -and ($expectedExtension -notin @('.png', '.mp4') -or [IO.Path]::GetExtension($selected) -ne $expectedExtension)) {
    throw 'Unexpected fixture extension'
}
$batch = $env:VETRA_FIXTURE_DIALOG_KIND -eq 'batch'
$confirmation = switch ($env:VETRA_FIXTURE_DIALOG_KIND) {
    'overwrite' { 6 }
    'decline' { 7 }
    default { 0 }
}
if ($selected) {
    $directory = if ($batch) { $selected } else { Split-Path -LiteralPath $selected }
    $root = Split-Path -LiteralPath $directory
    $allowed = if ($batch) { @('exports', 'migration-target') } else { @('exports', 'staged-exports') }
    if ((Split-Path -Leaf $directory) -notin $allowed -or !(Test-Path -LiteralPath (Join-Path $root '.vetra-p2-fixture') -PathType Leaf)) {
        throw 'Save target is not inside the isolated export directory'
    }
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class FixtureSaveDialog {
    delegate bool Callback(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Callback callback, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr arg, StringBuilder text, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", EntryPoint="PostMessageW")] static extern bool PostMessage(IntPtr window, uint message, IntPtr arg, IntPtr choice);

    static string Class(IntPtr window) {
        var name = new StringBuilder(128);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }

    public static IntPtr Find(int pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((window, _) => {
            int windowPid;
            GetWindowThreadProcessId(window, out windowPid);
            if (windowPid != pid || !IsWindowVisible(window) || Class(window) != "#32770") return true;
            if (GetDlgItem(window, 1) == IntPtr.Zero || GetDlgItem(window, 2) == IntPtr.Zero) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    public static IntPtr FindConfirmation(int pid, IntPtr owner) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((window, _) => {
            int windowPid;
            GetWindowThreadProcessId(window, out windowPid);
            if (windowPid != pid || GetWindow(window, 4) != owner || !IsWindowVisible(window)) return true;
            if (ConfirmationButton(window, 'Y') == IntPtr.Zero || ConfirmationButton(window, 'N') == IntPtr.Zero) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    static IntPtr ConfirmationButton(IntPtr prompt, char key) {
        var standard = GetDlgItem(prompt, key == 'Y' ? 6 : 7);
        if (standard != IntPtr.Zero) return standard;
        var found = IntPtr.Zero;
        EnumChildWindows(prompt, (child, _) => {
            if (!IsWindowVisible(child) || Class(child) != "Button" || ReadText(child).IndexOf("&" + key, StringComparison.OrdinalIgnoreCase) < 0) return true;
            found = child;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    public static bool ChooseConfirmation(IntPtr prompt, bool accept) {
        var button = ConfirmationButton(prompt, accept ? 'Y' : 'N');
        return button != IntPtr.Zero && PostMessage(button, 0x00F5, IntPtr.Zero, IntPtr.Zero);
    }

    public static bool Exists(IntPtr window) { return IsWindow(window); }

    public static string ReadText(IntPtr window) {
        var text = new StringBuilder(32767);
        IntPtr result;
        if (SendMessageTimeout(window, 0x000D, (IntPtr)text.Capacity, text, 2, 1000, out result) == IntPtr.Zero) return "";
        return text.ToString();
    }

    public static bool WriteText(IntPtr edit, string path) {
        IntPtr result;
        return edit != IntPtr.Zero && SendMessageTimeout(edit, 0x000C, IntPtr.Zero, new StringBuilder(path), 2, 1000, out result) != IntPtr.Zero && ReadText(edit) == path;
    }

    public static bool Submit(IntPtr dialog, string path, string expectedExtension) {
        IntPtr edit = IntPtr.Zero;
        int matches = 0;
        EnumChildWindows(dialog, (window, _) => {
            if (!IsWindowVisible(window) || Class(window) != "Edit") return true;
            var text = ReadText(window);
            if (String.IsNullOrEmpty(expectedExtension) ? text != "native-copy.mp4" : !text.EndsWith(expectedExtension, StringComparison.OrdinalIgnoreCase)) return true;
            edit = window;
            matches++;
            return true;
        }, IntPtr.Zero);
        return matches == 1 && WriteText(edit, path) && Choose(dialog, 1);
    }

    public static bool Choose(IntPtr window, int command) {
        IntPtr button = GetDlgItem(window, command);
        return button != IntPtr.Zero && PostMessage(window, 0x0111, (IntPtr)command, button);
    }
}
'@

$until = [DateTime]::UtcNow.AddSeconds(12)
do {
    $dialog = [FixtureSaveDialog]::Find($fixtureProcess.Id)
    if ($dialog -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 100 }
} until ($dialog -ne [IntPtr]::Zero -or [DateTime]::UtcNow -ge $until)
if ($dialog -eq [IntPtr]::Zero) { throw 'Native Save As window not found' }
if ($selected -and $batch) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $element = [Windows.Automation.AutomationElement]::FromHandle($dialog)
    $condition = [Windows.Automation.AndCondition]::new(
        [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, (Split-Path -Leaf $selected)),
        [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::ListItem)
    )
    $deadline = [DateTime]::UtcNow.AddSeconds(4)
    do {
        $folder = $element.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
        if (!$folder) { Start-Sleep -Milliseconds 100 }
    } until ($folder -or [DateTime]::UtcNow -ge $deadline)
    if (!$folder) { throw 'Expected fixture folder was not visible in the native picker' }
    $folder.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
    if (![FixtureSaveDialog]::Choose($dialog, 1)) { throw 'Cannot confirm isolated export directory' }
} elseif ($selected) {
    if (![FixtureSaveDialog]::Submit($dialog, $selected, $expectedExtension)) { throw 'Native Save As target was not submitted' }
    if ($confirmation) {
        $until = [DateTime]::UtcNow.AddSeconds(5)
        do {
            $prompt = [FixtureSaveDialog]::FindConfirmation($fixtureProcess.Id, $dialog)
            if ($prompt -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 80 }
        } until ($prompt -ne [IntPtr]::Zero -or [DateTime]::UtcNow -ge $until)
        if ($prompt -eq [IntPtr]::Zero -or ![FixtureSaveDialog]::ChooseConfirmation($prompt, $confirmation -eq 6)) { throw 'Native overwrite confirmation did not accept a decision' }
        if ($confirmation -eq 7) {
            $until = [DateTime]::UtcNow.AddSeconds(3)
            while ([FixtureSaveDialog]::Exists($prompt) -and [DateTime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 80 }
            if ([FixtureSaveDialog]::Exists($prompt)) { throw 'Declining overwrite did not close the confirmation' }
            if (![FixtureSaveDialog]::Choose($dialog, 2)) { throw 'Native Save As dialog did not accept cancel after declining overwrite' }
        }
    }
} elseif (![FixtureSaveDialog]::Choose($dialog, 2)) {
    throw 'Native Save As dialog did not accept cancel'
}

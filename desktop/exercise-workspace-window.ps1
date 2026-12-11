param(
    [Parameter(Mandatory)] [int] $FixturePid,
    [Parameter(Mandatory)] [string] $FixtureHost,
    [Parameter(Mandatory)] [ValidateSet('Inspect', 'Drag', 'OtherMonitor', 'Restore')] [string] $Action,
    [int] $X,
    [int] $Y
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FixtureWindow {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Mouse { public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] public struct Input { public uint Type; public Mouse Mouse; }
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpi);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetDoubleClickTime();
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] inputs, int size);
    public static void ClickState(uint flags) {
        if (SendInput(1, new[] { new Input { Mouse = new Mouse { Flags = flags } } }, Marshal.SizeOf<Input>()) != 1)
            throw new InvalidOperationException("Could not send fixture mouse input");
    }
}
"@

$previous = [FixtureWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
if ($previous -eq [IntPtr]::Zero) { throw 'Could not select physical-pixel coordinates' }
try {
    $process = Get-Process -Id $FixturePid
    if ($process.Path -ne $FixtureHost -or $process.MainWindowHandle -eq [IntPtr]::Zero) { throw 'Expected the isolated host window' }
    $hwnd = $process.MainWindowHandle
    function Read-Window {
        $bounds = [FixtureWindow+Rect]::new()
        if (![FixtureWindow]::GetWindowRect($hwnd, [ref]$bounds)) { throw 'Window rectangle unavailable' }
        return @{ x = $bounds.Left; y = $bounds.Top; width = $bounds.Right - $bounds.Left; height = $bounds.Bottom - $bounds.Top;
            dpi = [FixtureWindow]::GetDpiForWindow($hwnd); monitor = [FixtureWindow]::MonitorFromWindow($hwnd, 2).ToInt64() }
    }
    switch ($Action) {
        'Drag' {
            $point = [FixtureWindow+Point]::new()
            $point.X = $X
            $point.Y = $Y
            if (![FixtureWindow]::ClientToScreen($hwnd, [ref]$point)) { throw 'Could not locate caption' }
            $cursor = [FixtureWindow+Point]::new()
            if (![FixtureWindow]::GetCursorPos([ref]$cursor)) { throw 'Could not read cursor location' }
            $foreground = [FixtureWindow]::GetForegroundWindow()
            $hit = [FixtureWindow]::GetAncestor([FixtureWindow]::WindowFromPoint($point), 2)
            $pressed = [bool]([FixtureWindow]::GetAsyncKeyState(1) -band 0x8000)
            if ($hit -ne $hwnd -or $pressed) {
                throw "Fixture caption cannot receive input: target=$hwnd foreground=$foreground hit=$hit screen=$($point.X),$($point.Y) buttonDown=$pressed"
            }
            $before = Read-Window
            $dx = 84
            $down = $false
            try {
                if (![FixtureWindow]::SetCursorPos($point.X, $point.Y)) { throw 'Could not reach fixture caption' }
                if ($foreground -ne $hwnd) {
                    [FixtureWindow]::ClickState(2)
                    $down = $true
                    [FixtureWindow]::ClickState(4)
                    $down = $false
                    Start-Sleep -Milliseconds ([FixtureWindow]::GetDoubleClickTime() + 150)
                }
                if ([FixtureWindow]::GetForegroundWindow() -ne $hwnd -or
                    [FixtureWindow]::GetAncestor([FixtureWindow]::WindowFromPoint($point), 2) -ne $hwnd) { throw 'Fixture caption did not gain foreground' }
                [FixtureWindow]::ClickState(2)
                $down = $true
                Start-Sleep -Milliseconds 180
                foreach ($part in 1..6) {
                    if ([FixtureWindow]::GetForegroundWindow() -ne $hwnd) { throw 'Fixture lost foreground during drag' }
                    if (![FixtureWindow]::SetCursorPos($point.X + $dx * $part / 6, $point.Y + 42 * $part / 6)) { throw 'Could not move native pointer' }
                    Start-Sleep -Milliseconds 40
                }
            } finally {
                try { if ($down) { [FixtureWindow]::ClickState(4) } }
                finally { [void][FixtureWindow]::SetCursorPos($cursor.X, $cursor.Y) }
            }
            Start-Sleep -Milliseconds 300
            $after = Read-Window
            if ([Math]::Abs($after.x - $before.x) -lt 40 -or [Math]::Abs($after.y - $before.y) -lt 20) {
                throw "Native caption drag did not move fixture: $($before | ConvertTo-Json -Compress) -> $($after | ConvertTo-Json -Compress)"
            }
        }
        'OtherMonitor' {
            Add-Type -AssemblyName System.Windows.Forms
            $current = (Read-Window).monitor
            $other = [Windows.Forms.Screen]::AllScreens | Where-Object {
                $point = [FixtureWindow+Point]::new()
                $point.X = $_.Bounds.Left + [int]($_.Bounds.Width / 2)
                $point.Y = $_.Bounds.Top + [int]($_.Bounds.Height / 2)
                [FixtureWindow]::MonitorFromPoint($point, 0).ToInt64() -notin @(0, $current)
            } | Select-Object -First 1
            if (!$other) { throw 'No second active display was found' }
            $work = $other.WorkingArea
            if (![FixtureWindow]::SetWindowPos($hwnd, [IntPtr]::Zero, $work.Left + 60, $work.Top + 60, 0, 0, 0x15)) { throw 'Could not move fixture to second display' }
            Start-Sleep -Milliseconds 350
        }
        'Restore' {
            if (![FixtureWindow]::SetWindowPos($hwnd, [IntPtr]::Zero, $X, $Y, 0, 0, 0x15)) { throw 'Could not restore fixture position' }
        }
    }
    Read-Window | ConvertTo-Json -Compress
} finally {
    [void][FixtureWindow]::SetThreadDpiAwarenessContext($previous)
}

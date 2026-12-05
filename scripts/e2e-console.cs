using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

// The console a turri runs on, on Windows - what scripts/terminal.py is elsewhere, without the screen. Windows has no
// signals: Ctrl-C is an event of the console a process is on, and a process the suite starts has Ctrl-C turned off, as
// every process sshd starts has. src/windows.ts builds this with the .NET Framework's C# compiler, once a machine.
//
//   run <pid file> <program> [args...]   runs the program on this console with Ctrl-C on, as a terminal runs it, writes
//                                        its pid to the pid file, and exits as it did. Ctrl-C leaves this alone.
//   ctrl-c <pid>                         types Ctrl-C at the console that process is on: every process on it gets it.
public static class E2EConsole {
  delegate bool Handler(uint ctrlType);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetConsoleCtrlHandler(Handler handler, bool add);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GenerateConsoleCtrlEvent(uint ctrlEvent, uint group);
  static readonly Handler Ignore = ctrlType => true;

  // An argument as the C runtime reads a command line back into arguments.
  static string Quote(string arg) {
    if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return arg;
    var quoted = new System.Text.StringBuilder("\"");
    int slashes = 0;
    foreach (char c in arg) {
      if (c == '\\') { slashes++; continue; }
      if (c == '"') quoted.Append('\\', slashes * 2 + 1); else quoted.Append('\\', slashes);
      slashes = 0;
      quoted.Append(c);
    }
    quoted.Append('\\', slashes * 2).Append('"');
    return quoted.ToString();
  }

  public static int Main(string[] args) {
    if (args.Length == 2 && args[0] == "ctrl-c") {
      FreeConsole();
      if (!AttachConsole(uint.Parse(args[1]))) return 2;
      SetConsoleCtrlHandler(Ignore, true);
      return GenerateConsoleCtrlEvent(0, 0) ? 0 : 3;
    }
    if (args.Length >= 3 && args[0] == "run") {
      // Ctrl-C on for this console's processes from here on - the program inherits it - and ignored by this one.
      SetConsoleCtrlHandler(null, false);
      SetConsoleCtrlHandler(Ignore, true);
      var rest = new string[args.Length - 3];
      Array.Copy(args, 3, rest, 0, rest.Length);
      var start = new ProcessStartInfo(args[2]) { UseShellExecute = false, Arguments = string.Join(" ", Array.ConvertAll(rest, Quote)) };
      using (var program = Process.Start(start)) {
        File.WriteAllText(args[1] + ".writing", program.Id.ToString());
        File.Move(args[1] + ".writing", args[1]);
        program.WaitForExit();
        return program.ExitCode;
      }
    }
    Console.Error.WriteLine("usage: e2e-console run <pid file> <program> [args...] | ctrl-c <pid>");
    return 64;
  }
}

using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;
using System.Windows.Forms;

[assembly:AssemblyTitle("灵感 AI 社区版")]
[assembly:AssemblyProduct("LingGanAI Community")]
[assembly:AssemblyVersion("0.5.0.0")]

internal static class Setup {
    const string Product = "LingGanAI-Community", Label = "灵感 AI 社区版";
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\LingGanAI-Community";
    const string Node = "node-v24.22.3-win-x64", Media = "ffmpeg-9.1-essentials_build";
    static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),Product);
    static string At(string name) { return Path.Combine(Root,name); }
    static string Exe { get { return At("LingGanAI.exe"); } }
    static string App { get { return At("app"); } }
    static string Marker { get { return At("community-v050.id"); } }
    static string Self { get { return Assembly.GetExecutingAssembly().Location; } }
    static readonly string[] Links = { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
        Environment.GetFolderPath(Environment.SpecialFolder.Programs) };
    internal static bool Installed {get {return File.Exists(Marker) && File.Exists(Exe) && File.Exists(Path.Combine(App,"dist","worker.mjs"));}}
    internal static Action<int,string> Report = delegate {};
    static void Safe(string path) {
        if ((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0) throw new IOException("安装目录含有链接，请检查本机文件夹。");
    }
    static void Own() {
        Directory.CreateDirectory(Root);
        Safe(Root);
        if (!File.Exists(Marker)) {
            if (Directory.EnumerateFileSystemEntries(Root).Any()) throw new IOException("安装目录已有其他文件，已停止以保护原文件。");
            File.WriteAllText(Marker,Product);
        }
        Safe(Marker);
        if (File.ReadAllText(Marker)!=Product) throw new IOException("无法确认社区版安装目录。");
        foreach (string p in Directory.GetFileSystemEntries(Root)) Safe(p);
    }
    static void RemoveTree(string path) {
        if(!Directory.Exists(path)) return;
        Safe(path);
        foreach(string d in Directory.GetDirectories(path)) RemoveTree(d);
        foreach(string f in Directory.GetFiles(path)) File.Delete(f);
        Directory.Delete(path);
    }
    static string Digest(string file) {
        using(var s=File.OpenRead(file)) using(var h=SHA256.Create())
            return BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant();
    }
    static void Download(string name,string url,string expected,int start,int end,string label) {
        var file=At(name+".zip");
        if(File.Exists(file)&&Digest(file)==expected)return;
        var temp=file+".part";
        if(File.Exists(temp)&&Digest(temp)==expected) {
            if(File.Exists(file))File.Delete(file);
            File.Move(temp,file);return;
        }
        for(int trial=1;trial<=3;trial++) {
            try {
                Report(start,label+"   ·   正在连接下载站点");
                using(var http=new HttpClient {Timeout=TimeSpan.FromMinutes(5)})
                using(var response=http.GetAsync(url,HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult()) {
                    response.EnsureSuccessStatusCode();
                    if(response.RequestMessage.RequestUri.Scheme!="https")throw new IOException();
                    long size=response.Content.Headers.ContentLength??0,read=0,shown=0;
                    using(var input=response.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
                    using(var output=new FileStream(temp,FileMode.Create,FileAccess.Write,FileShare.None)) {
                        var b=new byte[131072];int n;
                        while((n=ReadBlock(input,b))>0) {
                            output.Write(b,0,n); read+=n;
                            if(read>300000000)throw new IOException();
                            if(read-shown>524288) {
                                shown=read;
                                Report(start+(size>0?(int)((end-start)*read/size):0),label+"   ·   "+(read>>20)+" MB"+(size>0?" / "+(size>>20)+" MB":""));
                            }
                        }
                    }
                }
                if(Digest(temp)!=expected)throw new InvalidDataException("文件校验未通过，未执行下载内容。");
                if(File.Exists(file))File.Delete(file);
                File.Move(temp,file);return;
            } catch {
                if(trial==3)throw new IOException(label+"失败。请检查网络、磁盘和 "+new Uri(url).Host+" 的访问，重试会复用校验通过的下载。");
                Thread.Sleep(1500);
            }
        }
    }
    static int ReadBlock(Stream s,byte[] b) {
        var work=s.ReadAsync(b,0,b.Length);
        if(!work.Wait(90000))throw new TimeoutException();
        return work.Result;
    }
    static void Extract(Stream stream,string target) {
        string prefix=Path.GetFullPath(target)+Path.DirectorySeparatorChar;
        using(var archive=new ZipArchive(stream,ZipArchiveMode.Read)) {
            foreach(var e in archive.Entries) {
                string path=Path.GetFullPath(Path.Combine(target,e.FullName));
                if(!path.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)||e.FullName.Contains(":"))throw new InvalidDataException();
                if(e.Name=="")continue;
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                e.ExtractToFile(path,false);
            }
        }
    }
    static string Run(string dir,string args,string message,string input=null) {
        string bin=At(Node);
        var start=new ProcessStartInfo(Path.Combine(bin,"node.exe"),args){
            WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
        };
        var env=start.EnvironmentVariables;
        foreach(string k in env.Keys.Cast<string>().ToArray())
            if(new[]{"NODE_","NPM_","COMMUNITY_","WORKERD_","MINIFLARE_","ESBUILD_","VITE_","CLOUDFLARE_","CF_","TSX_","SHARP_"}.Any(prefix=>k.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)))env.Remove(k);
        env["Path"]=bin+";"+At(Media+@"\bin")+";"+Environment.SystemDirectory+";"+Environment.GetEnvironmentVariable("SystemRoot");
        env["COMMUNITY_PORT"]="18946";
        env["npm_config_cache"]=At("cache");
        env["npm_config_userconfig"]=At("empty.npmrc");
        env["npm_config_globalconfig"]=At("empty-global.npmrc");
        env["npm_config_registry"]="https://registry.npmjs.org/";
        env["npm_config_update_notifier"]="false";
        using(var p=Process.Start(start)) {
            var result=p.StandardOutput.ReadToEndAsync();
            var errors=p.StandardError.ReadToEndAsync();
            if(input!=null) {
                var bytes=Encoding.UTF8.GetBytes(input);
                p.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
            }
            p.StandardInput.Close();
            p.WaitForExit();
            var text=result.Result.Trim();
            if(p.ExitCode!=0) {
                var err=errors.Result;
                if(err.Contains("端口")&&err.Contains("占用"))throw new IOException("本机端口 18946 已被占用。请先关闭占用程序，再重试。");
                if(err.Contains("85%"))throw new IOException("磁盘使用率已达 85%，请先清理空间。");
                if(err.Contains("ENOSPC"))throw new IOException("磁盘空间不足，请清理后再试。");
                throw new IOException(message);
            }
            return text;
        }
    }
    internal static string Control(string command,string input=null) {
        Own();
        if(!Installed)throw new IOException("安装文件不完整，请重新打开安装包。");
        if(command=="create"||command=="codes"||command=="status")
            return Run(App,"scripts/windows/desktop.mjs "+command,"无法获取本机状态，请重新打开控制台。",input);
        Run(App,"scripts/manage.mjs "+command+" --no-browser","操作未完成。请检查磁盘空间、端口和系统运行库，待本机任务结束后再试。");
        return Control("status");
    }
    static void Shortcuts(bool add) {
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        foreach(string folder in Links) {
            if(String.IsNullOrWhiteSpace(folder)||!Directory.Exists(folder))continue;
            string file=Path.Combine(folder,Label+".lnk");
            dynamic link=shell.CreateShortcut(file);
            if(File.Exists(file)&&!String.Equals((string)link.TargetPath,Exe,StringComparison.OrdinalIgnoreCase))continue;
            if(add) {link.TargetPath=Exe;link.WorkingDirectory=Root;link.Description=Label;link.Arguments="";link.Save();}
            else if(File.Exists(file))File.Delete(file);
        }
    }
    static void Register() {
        if(!File.Exists(Exe))File.Copy(Self,Exe);
        using(var key=Registry.CurrentUser.CreateSubKey(Key)) {
            key.SetValue("DisplayName",Label);
            key.SetValue("DisplayVersion","0.5.0");
            key.SetValue("DisplayIcon",Exe);
            key.SetValue("InstallLocation",Root);
            key.SetValue("UninstallString","\""+Exe+"\" /uninstall");
            key.SetValue("NoModify",1);key.SetValue("NoRepair",1);
        }
        Shortcuts(true);
        File.Delete(At("installing"));
    }
    internal static void Install() {
        Own();
        if(Installed){Register();return;}
        if(Directory.Exists(App)){
            if(!File.Exists(At("installing"))||!File.Exists(Path.Combine(App,"dist","worker.mjs")))
                throw new IOException("检测到已有程序目录，未覆盖。请先备份并核对原安装。");
            Finish();
            return;
        }
        if(new DriveInfo(Path.GetPathRoot(Root)).AvailableFreeSpace<3L*1024*1024*1024)throw new IOException("请先在系统盘预留至少 3 GB 空间。");
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        Download("node","https://nodejs.org/dist/v24.22.3/"+Node+".zip","e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f",2,16,"下载 Node.js");
        Download("media","https://www.gyan.dev/ffmpeg/builds/packages/"+Media+".zip","b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd",16,50,"下载视频工具");
        Report(51,"正在准备本机独立运行环境");
        foreach(string dir in new[]{Node,Media,"staging"})RemoveTree(At(dir));
        using(var f=File.OpenRead(At("node.zip")))Extract(f,Root);
        using(var f=File.OpenRead(At("media.zip")))Extract(f,Root);
        var stage=At("staging");
        using(var f=Assembly.GetExecutingAssembly().GetManifestResourceStream("Source"))Extract(f,stage);
        string cli="\""+Path.Combine(At(Node),@"node_modules\npm\bin\npm-cli.js")+"\" ";
        foreach(string dir in new[]{stage,Path.Combine(stage,"commerce-lab")}) {
            Report(dir==stage?60:74,dir==stage?"正在安装工作台组件，首次下载可能需要几分钟":"正在安装无限画布组件");
            Run(dir,cli+"ci --include=dev --include=optional --no-audit --no-fund --ignore-scripts --fetch-retries=2 --fetch-timeout=180000","组件安装失败，请检查磁盘与 registry.npmjs.org 的连接后重试。");
        }
        Report(82,"正在构建工作台和画布");
        Run(stage,cli+"run build","构建失败，请检查剩余空间和 Windows 运行库。");
        Report(93,"检查本机媒体工具与服务");
        Run(stage,"scripts/windows/desktop.mjs tools","媒体工具未通过本机检查，请检查安全软件的隔离记录。");
        Run(stage,"-e \"process.exit(require('node:child_process').spawnSync('node_modules/@cloudflare/workerd-windows-64/bin/workerd.exe',['--version'],{windowsHide:true}).status===0?0:1)\"","请安装微软 Visual C++ 2015–2022 x64 运行库后重试。");
        File.WriteAllText(At("installing"),Product);
        Directory.Move(stage,App);
        Finish();
    }
    static void Finish() {
        if(File.Exists(At("restore.txt"))) {
            var previous=File.ReadAllText(At("restore.txt"));
            if(!System.Text.RegularExpressions.Regex.IsMatch(previous,@"^saved-[a-f0-9]{32}$"))throw new IOException("原数据目录记录异常。");
            Safe(At(previous));
            foreach(var folder in new[]{".data","backups"}) {
                var old=Path.Combine(At(previous),folder);
                if(Directory.Exists(old)){Safe(old);Directory.Move(old,Path.Combine(App,folder));}
            }
            File.Delete(At("restore.txt"));
        }
        foreach(string file in new[]{"node.zip","media.zip"})File.Delete(At(file));
        RemoveTree(At("cache"));
        Register();
    }
    internal static void Uninstall() {
        Own();
        if(!File.Exists(At("removing"))) {
            if(!Installed)throw new IOException("未检测到完整安装，已保留所有文件。");
            Control("stop");
            File.WriteAllText(At("removing"),Product);
        }
        Shortcuts(false);
        if(Directory.Exists(App))RetainData();
        foreach(string d in new[]{Node,Media,"cache"})RemoveTree(At(d));
        if(String.Equals(Self,Exe,StringComparison.OrdinalIgnoreCase))
            File.Move(Exe,Path.Combine(Path.GetTempPath(),"LingGan-"+Guid.NewGuid().ToString("N")+".tmp"));
        else File.Delete(Exe);
        Registry.CurrentUser.DeleteSubKeyTree(Key,false);
        File.Delete(At("removing"));
    }
    static void RetainData() {
        Safe(Path.Combine(App,"commerce-lab"));
        foreach(var folder in new[]{"node_modules","dist",@"commerce-lab\node_modules",@"commerce-lab\dist-workflows"})RemoveTree(Path.Combine(App,folder));
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Source"))
        using(var archive=new ZipArchive(stream,ZipArchiveMode.Read)) {
            foreach(var e in archive.Entries) {
                var path=Path.Combine(App,e.FullName);
                if(!File.Exists(path))continue;
                for(var dir=Path.GetDirectoryName(path);dir!=App;dir=Path.GetDirectoryName(dir))Safe(dir);
                Safe(path);
                using(var h=SHA256.Create())using(var s=e.Open())
                    if(BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant()==Digest(path))File.Delete(path);
            }
        }
        var kept=At("saved-"+Guid.NewGuid().ToString("N"));
        File.WriteAllText(At("restore.txt"),Path.GetFileName(kept));
        Directory.Move(App,kept);
    }
}

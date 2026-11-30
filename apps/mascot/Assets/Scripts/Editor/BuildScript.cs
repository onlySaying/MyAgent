using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// 명령줄 빌드입니다. 에디터를 열지 않고:
//   Unity.exe -batchmode -quit -projectPath apps/mascot -executeMethod BuildScript.Build -logFile build.log
// 하는 일:
//   1. 저장소 assets/characters의 표정 PNG와 body/ 동작 프레임을 StreamingAssets/characters로 복사(원본은 한 곳에만)
//   2. 빈 장면 하나(코드가 다 만든다) 확인
//   3. 투명 창에 필요한 Player 설정(DXGI flip model 끄기 등) 후 Windows 64비트로 빌드 → Build/NoiSian.exe
public static class BuildScript
{
    public static void Build()
    {
        var project = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        var repoChars = Path.GetFullPath(Path.Combine(project, "..", "..", "assets", "characters"));
        var target = Path.Combine(Application.dataPath, "StreamingAssets", "characters");
        Directory.CreateDirectory(target);
        var n = 0;
        foreach (var f in Directory.GetFiles(repoChars, "*.png"))
        {
            File.Copy(f, Path.Combine(target, Path.GetFileName(f)), true);
            n++;
        }
        // SD 몸 동작 프레임(scripts/cut-sprites.py가 만든다)
        var repoBody = Path.Combine(repoChars, "body");
        if (Directory.Exists(repoBody))
        {
            var bodyTarget = Path.Combine(target, "body");
            Directory.CreateDirectory(bodyTarget);
            foreach (var f in Directory.GetFiles(repoBody, "*.png"))
            {
                File.Copy(f, Path.Combine(bodyTarget, Path.GetFileName(f)), true);
                n++;
            }
        }
        // 부품 리그(scripts/cut-rig.py가 자른 부품 + rig.json)
        var repoRig = Path.Combine(repoChars, "rig");
        if (Directory.Exists(repoRig))
            foreach (var dir in Directory.GetDirectories(repoRig))
            {
                var rigTarget = Path.Combine(target, "rig", Path.GetFileName(dir));
                Directory.CreateDirectory(rigTarget);
                foreach (var f in Directory.GetFiles(dir))
                {
                    if (!f.EndsWith(".png") && !f.EndsWith(".json")) continue;
                    File.Copy(f, Path.Combine(rigTarget, Path.GetFileName(f)), true);
                    n++;
                }
            }
        Debug.Log($"[Build] 그림 {n}장 복사: {repoChars} → {target}");

        var cfg = Path.Combine(Application.dataPath, "StreamingAssets", "mascot.json");
        if (!File.Exists(cfg))
            File.WriteAllText(cfg, "{\n  \"server\": \"ws://127.0.0.1:55558/ws\",\n  \"web\": \"http://localhost:55558/\",\n  \"scale\": 0.6\n}\n");

        const string scenePath = "Assets/Scenes/Main.unity";
        if (!File.Exists(Path.Combine(project, scenePath)))
        {
            Directory.CreateDirectory(Path.Combine(project, "Assets", "Scenes"));
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            EditorSceneManager.SaveScene(scene, scenePath);
        }
        AssetDatabase.Refresh();

        PlayerSettings.companyName = "MyAgent";
        PlayerSettings.productName = "NoiSian";
        PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
        PlayerSettings.defaultScreenWidth = 1280; // 실행하면 화면 전체 크기로 바꾼다(TransparentWindow)
        PlayerSettings.defaultScreenHeight = 720;
        PlayerSettings.resizableWindow = false;
        PlayerSettings.runInBackground = true;
        PlayerSettings.visibleInBackground = true;
        PlayerSettings.forceSingleInstance = true;
        PlayerSettings.allowFullscreenSwitch = false;
        PlayerSettings.useFlipModelSwapchain = false; // 이게 켜져 있으면 창 투명이 안 된다
        PlayerSettings.SplashScreen.show = false;
        // 투명 창은 DirectX 11에서만 확실하다. Unity 6 기본(DX12 포함)에서는 카메라의 알파가 창에 반영되지 않아 검은 배경이 됐다
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.StandaloneWindows64, false);
        PlayerSettings.SetGraphicsAPIs(BuildTarget.StandaloneWindows64, new[] { UnityEngine.Rendering.GraphicsDeviceType.Direct3D11 });
        QualitySettings.antiAliasing = 0;

        var opts = new BuildPlayerOptions
        {
            scenes = new[] { scenePath },
            locationPathName = Path.Combine(project, "Build", "NoiSian.exe"),
            target = BuildTarget.StandaloneWindows64,
            options = BuildOptions.None,
        };
        var report = BuildPipeline.BuildPlayer(opts);
        Debug.Log($"[Build] 결과: {report.summary.result}, 오류 {report.summary.totalErrors}, {report.summary.totalSize / 1024 / 1024}MB");
        if (Application.isBatchMode) EditorApplication.Exit(report.summary.result == UnityEditor.Build.Reporting.BuildResult.Succeeded ? 0 : 1);
    }
}

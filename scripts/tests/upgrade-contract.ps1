function Assert-UpgradeHost {
    $trusted = @('PeterShanxin', 'ianmeowmeow')
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
        $env:GITHUB_REPOSITORY -ne 'PeterShanxin/Meowcal-Sub' -or $env:GITHUB_REF -ne 'refs/heads/main' -or
        $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or
        $trusted -notcontains $env:GITHUB_ACTOR -or $trusted -notcontains $env:GITHUB_TRIGGERING_ACTOR -or
        $env:UPGRADE_MODEL_TERMS -ne 'true' -or $env:MEOWCAL_USAGE_DISABLED -ne '1' -or
        $env:UPGRADE_SHA -notmatch '^[a-f0-9]{40}$' -or $env:UPGRADE_RUN -notmatch '^[1-9][0-9]{1,17}$' -or
        $env:UPGRADE_CHANNEL -notin @('store','direct') -or $env:UPGRADE_ARCH -notin @('arm64','x64') -or
        [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne $env:UPGRADE_ARCH) {
        throw 'Requires a trusted, authorized main dispatch on a native GitHub-hosted Windows runner.'
    }
}

function Assert-Preflight($Run, $RunId, $Revision) {
    $trusted = @('PeterShanxin', 'ianmeowmeow')
    if ($Run.id -ne $RunId -or -not $Run.repository.id -or $Run.repository.full_name -ne 'PeterShanxin/Meowcal-Sub' -or
        $Run.head_repository.id -ne $Run.repository.id -or $Run.head_branch -ne 'main' -or
        $Run.actor.login -notin $trusted -or $Run.triggering_actor.login -notin $trusted -or
        $Run.event -ne 'workflow_dispatch' -or $Run.path -ne '.github/workflows/release-preflight.yml' -or
        $Run.status -ne 'completed' -or $Run.conclusion -ne 'success' -or $Run.head_sha -ne $Revision) {
        throw 'Expected the successful main release preflight for the supplied commit.'
    }
}

function Assert-UpgradeArtifact($Artifact, $Run) {
    $source = $Artifact.workflow_run
    if ($Artifact.expired -ne $false -or $Artifact.digest -notmatch '^sha256:[a-f0-9]{64}$' -or
        $Artifact.id -notmatch '^[1-9][0-9]+$' -or $source.id -ne $Run.id -or
        $source.repository_id -ne $Run.repository.id -or $source.head_repository_id -ne $Run.repository.id -or
        $source.head_branch -ne 'main' -or $source.head_sha -ne $Run.head_sha) {
        throw 'Unexpected package provenance.'
    }
}

function Assert-UpgradeDigest($Path, $Digest) {
    if ("sha256:$((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash)" -ne $Digest) {
        throw 'Installer or artifact SHA-256 mismatch.'
    }
}

param(
    [switch]$PreviewDependencies
)

$ErrorActionPreference = 'Stop'

function Read-GitSql {
    param(
        [string]$Ref,
        [string]$Path
    )

    $content = git show ($Ref + ":" + $Path)

    if ($LASTEXITCODE -ne 0) {
        throw "No se pudo recuperar: $Path"
    }

    return ($content -join "`n")
}

function Get-MigrationBody {
    param(
        [string]$Sql
    )

    $match = [regex]::Match(
        $Sql,
        '(?is)^\s*BEGIN\s*;\s*(.*?)\s*COMMIT\s*;\s*$'
    )

    if (-not $match.Success) {
        throw "No se encontraron BEGIN y COMMIT"
    }

    return $match.Groups[1].Value
}

$repoRoot = Resolve-Path (
    Join-Path $PSScriptRoot '../../..'
)

Push-Location $repoRoot

try {

    $fixtureSource = Get-Content -Raw `
        backend/test/sql/deliveries-rls.sql

    $fixtureMatch = [regex]::Match(
        $fixtureSource,
        '(?ms)^DO \$setup\$[\s\S]*?^\$setup\$;'
    )

    if (-not $fixtureMatch.Success) {
        throw "No se encontraron los fixtures ED-209"
    }

    $fixture = $fixtureMatch.Value

    $checks = Get-Content -Raw `
        backend/test/sql/deliveries-operational-audit-checks.sql

    $sql = "BEGIN;`n"

    if ($PreviewDependencies) {

        Write-Host "ED-209: modo de previsualizacion"

        $source66 = Read-GitSql `
            -Ref 'ca4a67cbb6bb516bcdef5f5c32cd7b138a6bdc00' `
            -Path 'backend/prisma/migrations/20261221193000_operational_audit_writer/migration.sql'

        $source69 = Read-GitSql `
            -Ref '4c7f8ec70618f7e145cdd6eda920e3ac0ac2791c' `
            -Path 'backend/prisma/migrations/20261223020000_access_operational_audit/migration.sql'

        $draft = Get-Content -Raw `
            backend/test/sql/drafts/ed209-operational-audit-draft.sql

        $sql += (Get-MigrationBody $source66) + "`n"

        $sql += (Get-MigrationBody $source69) + "`n"

        $sql += (Get-MigrationBody $draft) + "`n"

    }

    $sql += $fixture + "`n"

    $sql += $checks + "`n"

    $sql += "ROLLBACK;"

    $sql | docker exec -i `
        -e PGPASSWORD=postgres `
        supabase_db_ediflow `
        psql -X `
        -h 127.0.0.1 `
        -U postgres `
        -d postgres `
        -v ON_ERROR_STOP=1

    if ($LASTEXITCODE -ne 0) {
        throw "Fallaron las pruebas de auditoria ED-209"
    }

    Write-Host "ED-209: PRUEBAS DE AUDITORIA CORRECTAS"

} finally {

    Pop-Location

}

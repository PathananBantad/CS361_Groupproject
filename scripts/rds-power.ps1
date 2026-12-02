# Start / stop / show the DocuFlow RDS instance to save cost.
#   .\scripts\rds-power.ps1 -Action start    (or stop, status)
# AWS restarts a stopped instance automatically after 7 days; run stop again.
param(
    [Parameter(Mandatory = $true)][ValidateSet("start", "stop", "status")][string]$Action,
    [string]$AwsProfile = "docuflow-new",
    [string]$Region = "ap-southeast-2",
    [string]$ExpectedAccountId = "735188459911",
    [string]$InstanceIdentifier = "docuflow-dev-db"
)

$account = aws sts get-caller-identity --profile $AwsProfile --query Account --output text
if ($LASTEXITCODE -ne 0 -or $account.Trim() -ne $ExpectedAccountId) { throw "AWS account does not match $ExpectedAccountId" }

$common = @("--db-instance-identifier", $InstanceIdentifier, "--profile", $AwsProfile, "--region", $Region)
switch ($Action) {
    "start" {
        aws rds start-db-instance @common --query "DBInstance.DBInstanceStatus" --output text
        if ($LASTEXITCODE -ne 0) { throw "Start failed" }
        Write-Host "Waiting until available (about 5-10 minutes)..."
        aws rds wait db-instance-available @common
    }
    "stop" {
        aws rds stop-db-instance @common --query "DBInstance.DBInstanceStatus" --output text
        if ($LASTEXITCODE -ne 0) { throw "Stop failed" }
    }
}
aws rds describe-db-instances @common --query "DBInstances[0].[DBInstanceStatus,AutomaticRestartTime]" --output text

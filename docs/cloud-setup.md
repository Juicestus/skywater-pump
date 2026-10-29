# Recreate the Google Cloud setup

Use this sequence to recreate the setup. **Choose new project and bucket IDs:** both are globally unique, so the existing names won’t be available.

For the existing instance, use the [connection details and completed rollout record](cloud-operations.md#current-infrastructure-and-rollout). Its dev, prod, and test databases already have migration `0006`; these instructions are for creating a separate installation.

### 1. Create the project

1. Sign into [Google Cloud Console](https://console.cloud.google.com/) with the other Google account.
2. Open the **project selector → New project**.
3. Name it **Skywater Pump** and choose an available project ID.
4. Open **Billing** and link a billing account.
5. Under **APIs & Services → Library**, enable **Cloud SQL Admin API** and **Identity and Access Management (IAM) API**. Accept required dependency prompts. [Project guide](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects)

### 2. Create the PostgreSQL instance

Open **Cloud SQL → Create instance → PostgreSQL** and configure:

| Setting | Value |
| --- | --- |
| Instance ID | `skywater-pump` |
| Edition | Enterprise |
| PostgreSQL version | 18; ours currently reports 18.6 |
| Administrator | `postgres`; set and save a new password |
| Region / zone | `us-central1` / `us-central1-c` |
| Availability | Single zone |
| Compute | 2 vCPUs, 8 GB RAM |
| Storage | 10 GB SSD; automatic growth enabled |
| Connectivity | Public IP |
| Backup tier | Standard |
| Protection | Automated backups, point-in-time recovery, deletion protection, retained backups after deletion—all enabled |
| Database flag | `cloudsql.iam_authentication=on` |

Current additional settings: **Vertex AI integration off; Knowledge Catalog integration on**.

Click **Create**, then save the instance’s connection name:

`YOUR_PROJECT_ID:us-central1:skywater-pump`

The application uses the Cloud SQL connector, so public-IP authorized-network entries aren’t required. [Instance settings](https://docs.cloud.google.com/sql/docs/postgres/create-instance), [connector guidance](https://docs.cloud.google.com/sql/docs/postgres/connect-connectors)

### 3. Create the databases

Inside the instance, open **Databases → Create database** three times:

- `skywater_dev`
- `skywater_prod`
- `skywater_test`

Use the existing **`postgres`** login for all three; our chosen setup has no additional SQL users. [Database guide](https://docs.cloud.google.com/sql/docs/postgres/create-manage-databases)

### 4. Create the storage bucket and folders

1. Open **Cloud Storage → Buckets → Create**.
2. Choose a unique name, such as `YOUR_PROJECT_ID-pump-data`.
3. Select **Region: us-central1**, **Standard storage**, **Uniform access**, and **Public access prevention**.
4. Create the bucket, then create folders named **`dev`**, **`prod`**, and **`test`**.
5. For each folder, select **⋮ → Edit access → Enable** to enable folder management. [Bucket guide](https://docs.cloud.google.com/storage/docs/creating-buckets), [managed-folder guide](https://docs.cloud.google.com/storage/docs/creating-managing-managed-folders)

### 5. Create the development service account

1. Open **IAM & Admin → Service Accounts → Create service account**.
2. Name it **`skywater-dev`**.
3. Grant it **Cloud SQL Client** on the project.
4. Return to the bucket’s **`dev/` → ⋮ → Edit access → Add principal**.
5. Enter the service-account email and grant **Storage Object User** on that folder. [Folder permissions](https://docs.cloud.google.com/storage/docs/access-control/using-iam-for-managed-folders)

Our current development identity has broader GCS access than intended; that remains an outstanding permissions cleanup.

### 6. Download the credential

Open **Service Accounts → skywater-dev → Keys → Add key → Create new key → JSON → Create**. Save the downloaded file privately alongside the database password. [Key guide](https://docs.cloud.google.com/iam/docs/keys-create-delete)

You now have the Console infrastructure and credentials. Application migrations and imports recreate the tables and pump data afterward.
